import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { launchApp, openAiPane } from './helpers';

test('native background jobs survive the starting turn, enforce ownership and stop through IPC', async () => {
  let jobId = '', calls = 0;
  const text = (content: unknown): string => typeof content === 'string' ? content : Array.isArray(content) ? content.map(block => block.text ?? '').join('') : '';
  const server = createServer(async (req, res) => {
    if (req.method === 'GET') { res.end(JSON.stringify({ data: [] })); return; }
    calls++;
    let body = ''; for await (const chunk of req) body += chunk;
    const request = JSON.parse(body);
    const messages = request.messages as Array<{ role: string; content: unknown }>;
    const lastUser = messages.findLastIndex(message => message.role === 'user' && /^(BG_|\/unknown)/.test(text(message.content)));
    const prompt = lastUser < 0 ? '' : text(messages[lastUser].content);
    const results = messages.slice(lastUser + 1).filter(message => message.role === 'tool');
    if (prompt === 'BG_ERROR') { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'fixture unauthorized', type: 'authentication_error' } })); return; }
    for (const message of results) {
      try { const value = JSON.parse(text(message.content)); if (value.kind === 'background') jobId = value.jobId; } catch { /* ordinary tool text */ }
    }
    let tool: { name: string; arguments: string } | undefined;
    let reply = 'SLASH_STREAM_OK';
    const reviewing = messages.some(message => message.role === 'system' && text(message.content).startsWith('You review a proposed application tool call'));
    if (reviewing) reply = '{"decision":"allow","reason":"用户要求的工作区内检查"}';
    else if (!results.length && prompt === 'BG_AUTO') tool = { name: 'pwsh', arguments: JSON.stringify({ command: "Write-Output 'AUTO_EXECUTED'" }) };
    else if (!results.length && prompt === 'BG_START') tool = { name: 'pwsh', arguments: JSON.stringify({ command: "Write-Output 'BG_STARTED'; Start-Sleep -Seconds 30; Write-Output 'UNEXPECTED_COMPLETION'", run_in_background: true }) };
    else if (!results.length && ['BG_READ', 'BG_FOREIGN'].includes(prompt)) tool = { name: 'job_output', arguments: JSON.stringify({ job_id: jobId }) };
    else if (prompt === 'BG_START') reply = 'BACKGROUND_DISPATCHED';
    else if (prompt === 'BG_READ') reply = text(results[0].content);
    else if (prompt === 'BG_FOREIGN') reply = text(results[0].content);
    else if (prompt === 'BG_AUTO') reply = 'AUTO_POLICY_OK';
    const delta = tool ? { role: 'assistant', tool_calls: [{ index: 0, id: `call-${calls}`, type: 'function', function: tool }] } : { role: 'assistant', content: reply };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const chunk = (value: unknown, reason: string | null) => `data: ${JSON.stringify({ id: 'jobs', model: 'jobs-test', choices: [{ index: 0, delta: value, finish_reason: reason }], ...(reviewing && reason ? { usage: { prompt_tokens: 11, completion_tokens: 5, total_tokens: 16 } } : {}) })}\n\n`;
    res.write(chunk(delta, null)); res.write(chunk({}, tool ? 'tool_calls' : 'stop')); res.end('data: [DONE]\n\n');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const handle = await launchApp();
  let closed = false;
  try {
    await openAiPane(handle.win);
    await expect(handle.win.getByRole('button', { name: '新建对话', exact: true })).toBeEnabled({ timeout: 30000 });
    const id = await handle.win.evaluate(async port => {
      await window.todoList.settings.set({ provider: 'custom', customProviderId: 'jobs', customProviders: [{ id: 'jobs', name: 'Jobs', protocol: 'openai', baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'fixture', model: 'jobs-test' }] });
      const conversation = await window.todoList.conversation.create({ title: '后台任务验证' }); if (!conversation.ok) throw Error(conversation.message);
      await window.todoList.aiPermissionPreset.set({ conversationId: conversation.data.conversation.id, preset: 'workspace-write' });
      return conversation.data.conversation.id;
    }, port);
    const ask = (conversationId: string, prompt: string) => handle.win.evaluate(async ({ conversationId, prompt }) => {
      const off = window.todoList.on('ai:user-approval-request', request => { void window.todoList.aiUserApproval.answer(request.reqId, 'allow-once'); });
      try { return await window.todoList.ai.ask({ conversationId, prompt }); } finally { off(); }
    }, { conversationId, prompt });
    const help = await ask(id, '/help'); expect(help.ok && help.data.content).toContain('/compact');
    expect(calls).toBe(0);
    const start = await ask(id, 'BG_START'); expect(start.ok && start.data.content).toContain('BACKGROUND_DISPATCHED');
    expect(jobId).toBeTruthy();
    const snapshot = await handle.win.evaluate(id => window.todoList.ai.execution(id), id);
    expect(snapshot.ok && snapshot.data.invocations).toHaveLength(0);
    expect(snapshot.ok && snapshot.data.jobs).toEqual(expect.arrayContaining([expect.objectContaining({ id: jobId, status: 'running' })]));
    let output = '';
    await expect.poll(async () => {
      const result = await ask(id, 'BG_READ');
      if (!result.ok) throw Error(result.message);
      output += result.data.content;
      return output;
    }, { timeout: 15000, intervals: [500, 1000] }).toContain('BG_STARTED');
    const other = await handle.win.evaluate(async () => { const result = await window.todoList.conversation.create({ title: '另一个会话' }); if (!result.ok) throw Error(result.message); return result.data.conversation.id; });
    const foreign = await ask(other, 'BG_FOREIGN'); expect(foreign.ok && foreign.data.content).toContain('当前会话');
    const canceled = await handle.win.evaluate(id => window.todoList.ai.cancel(id), id);
    expect(canceled.ok).toBe(true);
    const stopped = await handle.win.evaluate(id => window.todoList.ai.execution(id), id);
    expect(stopped.ok && stopped.data.jobs).toEqual(expect.arrayContaining([expect.objectContaining({ id: jobId, status: 'killed' })]));
    const beforeUnknown = calls;
    const unknown = await ask(id, '/unknown stream this'); expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.message).toContain('未知系统命令');
    expect(calls).toBe(beforeUnknown);
    const error = await ask(other, 'BG_ERROR'); expect(error.ok).toBe(false);
    await handle.win.evaluate(id => window.todoList.aiPermissionPreset.set({ conversationId: id, preset: 'auto' }), id);
    const automatic = await handle.win.evaluate(async id => {
      let approvals = 0;
      const off = window.todoList.on('ai:user-approval-request', request => { approvals++; void window.todoList.aiUserApproval.answer(request.reqId, 'reject'); });
      try { return { result: await window.todoList.ai.ask({ conversationId: id, prompt: 'BG_AUTO' }), approvals }; } finally { off(); }
    }, id);
    expect(automatic.result.ok && automatic.result.data.content).toContain('AUTO_POLICY_OK');
    expect(automatic.approvals).toBe(0);
    expect(automatic.result.ok && automatic.result.data.tokensOut).toBeGreaterThanOrEqual(5);
    await handle.win.evaluate(id => window.todoList.aiPermissionPreset.set({ conversationId: id, preset: 'workspace-write' }), id);
    const history = await handle.win.evaluate(id => window.todoList.conversation.history(id), id);
    if (!history.ok) throw Error(history.message);
    expect(history.data.turns).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'user', text: '/help' }), expect.objectContaining({ type: 'assistant', text: expect.stringContaining('/compact') })]));
    const deletion = await ask(other, 'BG_START'); expect(deletion.ok).toBe(true);
    const deleted = await handle.win.evaluate(id => window.todoList.conversation.delete(id), other); expect(deleted.ok).toBe(true);
    const afterDelete = await handle.win.evaluate(id => window.todoList.ai.execution(id), other);
    expect(afterDelete.ok && afterDelete.data.jobs).toEqual([]);
    const shutdown = await ask(id, 'BG_START'); expect(shutdown.ok).toBe(true);
    const closing = Date.now(); await handle.app.close(); closed = true;
    expect(Date.now() - closing).toBeLessThan(10000);
  } finally { if (!closed) await handle.app.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
