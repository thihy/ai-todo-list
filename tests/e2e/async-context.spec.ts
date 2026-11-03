import { test, expect } from '@playwright/test';
import { createServer, type ServerResponse } from 'node:http';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchApp, createConversation, openAiPane } from './helpers';

for (const failSummary of [false, true]) test(`80% background summary ${failSummary ? 'failure preserves the active loop and original context' : 'keeps E running and sends F-E-G on the next turn'}`, async () => {
  test.setTimeout(60000);
  let summary: ServerResponse | undefined, eReply: ServerResponse | undefined, eLoopReply: ServerResponse | undefined;
  const requests: Array<{ messages: unknown[] }> = [];
  const frame = (response: ServerResponse, content: string, tokens = 1000) => {
    response.write(`data: ${JSON.stringify({ id: 'ctx', model: 'fixture', choices: [{ index: 0, delta: { content }, finish_reason: null }] })}\n\n`);
    response.write(`data: ${JSON.stringify({ id: 'ctx', model: 'fixture', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: tokens - 10, completion_tokens: 10, total_tokens: tokens } })}\n\n`);
    response.end('data: [DONE]\n\n');
  };
  const server = createServer(async (request, response) => {
    if (request.method === 'GET') { response.end(JSON.stringify({ data: [] })); return; }
    let body = ''; for await (const chunk of request) body += chunk;
    const payload = JSON.parse(body);
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write(`data: ${JSON.stringify({ id: 'ctx', model: 'fixture', choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }] })}\n\n`);
    if (JSON.stringify(payload.messages[0]).includes('context summarization assistant')) { summary = response; return; }
    requests.push(payload);
    if (requests.length === 1) frame(response, 'B_HISTORY '.repeat(60), 102400);
    else if (requests.length === 2) eReply = response;
    else if (payload.messages.at(-1).role === 'tool') eLoopReply = response;
    else frame(response, 'G_RESPONSE');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = mkdtempSync(join(tmpdir(), 'async-context-'));
  const config = join(root, 'config.json');
  writeFileSync(config, JSON.stringify({ provider: 'custom', customProviderId: 'ctx', customProviders: [{ id: 'ctx', name: 'Local fixture', protocol: 'openai', baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, apiKey: 'fixture', model: 'fixture' }] }));
  const h = await launchApp({ aiConfigPath: config, compactWindow: { enabled: false } });
  try {
    await createConversation(h.win, '异步上下文验收'); await openAiPane(h.win);
    const guide = h.win.getByRole('dialog', { name: '今日待办', exact: true });
    if (await guide.isVisible()) await guide.getByRole('button', { name: '关闭', exact: true }).click();
    const input = h.win.getByRole('textbox', { name: '向 AI 提问' });
    const footer = h.win.getByLabel('上下文用量', { exact: true });
    await input.fill('A_HISTORY '.repeat(60)); await input.press('Enter');
    await expect(h.win.getByRole('button', { name: '停止生成', exact: true })).toHaveCount(0);
    await expect(footer).toContainText('80%');
    await input.fill('E_MESSAGE'); await input.press('Enter');
    await expect.poll(() => !!summary && !!eReply).toBe(true);
    await expect(footer).toContainText('后台压缩中');
    await h.win.locator('.statusbar').screenshot({ path: test.info().outputPath('summary-running.png') });
    await expect(h.win.getByRole('button', { name: '停止生成', exact: true })).toBeVisible();
    expect(JSON.stringify(requests[1])).toContain('A_HISTORY'); expect(JSON.stringify(requests[1])).toContain('E_MESSAGE');
    if (failSummary) {
      summary!.write(`data: ${JSON.stringify({ id: 'ctx', model: 'fixture', choices: [{ index: 0, delta: {}, finish_reason: 'length' }] })}\n\n`);
      summary!.end('data: [DONE]\n\n');
      await expect(footer).toContainText('压缩失败，保留原上下文');
    } else {
      frame(summary!, 'F_SUMMARY');
      await expect(footer).toContainText('下次发送生效');
    }
    await expect(h.win.getByRole('button', { name: '停止生成', exact: true })).toBeVisible();
    await h.win.locator('.statusbar').screenshot({ path: test.info().outputPath('summary-ready-active-loop.png') });
    eReply!.write(`data: ${JSON.stringify({ id: 'ctx', model: 'fixture', choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'ctx-tool', type: 'function', function: { name: 'todo_list', arguments: '{"limit":1}' } }] }, finish_reason: null }] })}\n\n`);
    eReply!.write(`data: ${JSON.stringify({ id: 'ctx', model: 'fixture', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] })}\n\n`);
    eReply!.end('data: [DONE]\n\n');
    await expect.poll(() => !!eLoopReply).toBe(true);
    expect(JSON.stringify(requests[2])).toContain('A_HISTORY');
    expect(JSON.stringify(requests[2])).not.toContain('F_SUMMARY');
    frame(eLoopReply!, 'E_RESPONSE');
    await expect(h.win.getByRole('button', { name: '停止生成', exact: true })).toHaveCount(0);
    const toolRow = h.win.locator('[data-tool="todo_list"] .ai-disclosure');
    const arrow = toolRow.locator('[data-disclosure-toggle]');
    await expect(arrow).toBeVisible();
    const bounds = await toolRow.boundingBox(), arrowBounds = await arrow.boundingBox();
    expect(Math.abs(bounds!.x + bounds!.width - arrowBounds!.x - arrowBounds!.width)).toBeLessThan(2);
    await expect(toolRow.locator('[data-disclosure-header] svg')).toHaveCount(0);
    await arrow.click(); await expect(arrow).toHaveAttribute('aria-expanded', 'true');
    await arrow.click(); await expect(arrow).toHaveAttribute('aria-expanded', 'false');
    await input.fill('G_MESSAGE'); await input.press('Enter');
    await expect(h.win.getByText('G_RESPONSE', { exact: true })).toBeVisible();
    await expect(footer).not.toContainText('— tok/s');
    expect(await footer.evaluate(element => element.closest('footer')?.classList.contains('statusbar'))).toBe(true);
    const wire = JSON.stringify(requests.at(-1));
    for (const value of ['E_MESSAGE', 'E_RESPONSE', 'G_MESSAGE']) expect(wire).toContain(value);
    expect(wire).toContain('"tool_call_id":"ctx-tool"');
    if (failSummary) { expect(wire).toContain('A_HISTORY'); expect(wire).toContain('B_HISTORY'); }
    else { expect(wire).toContain('F_SUMMARY'); expect(wire).not.toContain('A_HISTORY'); expect(wire).not.toContain('B_HISTORY'); }
    await h.win.reload(); await openAiPane(h.win);
    await expect(h.win.getByText('G_RESPONSE', { exact: true })).toBeVisible();
    await expect(h.win.getByRole('log').getByText('A_HISTORY '.repeat(60).trim(), { exact: true })).toBeVisible();
  } finally { await h.app.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); rmSync(root, { recursive: true, force: true }); }
});
