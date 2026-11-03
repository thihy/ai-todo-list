import { test, expect } from '@playwright/test';
import { createServer, type ServerResponse } from 'node:http';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchApp, openAiPane } from './helpers';

test('manual automation executes real PowerShell and shows actual completion and unattended failures', async () => {
  test.setTimeout(60000);
  let releaseFirst: (() => void) | undefined;
  const requests: Array<{ messages: Array<{ role: string; content: unknown }> }> = [];
  const send = (response: ServerResponse, delta: unknown, finish: string) => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write(`data: ${JSON.stringify({ id: 'automation', model: 'fixture', choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`);
    response.write(`data: ${JSON.stringify({ id: 'automation', model: 'fixture', choices: [{ index: 0, delta: {}, finish_reason: finish }] })}\n\n`);
    response.end('data: [DONE]\n\n');
  };
  const server = createServer(async (request, response) => {
    if (request.method === 'GET') { response.end(JSON.stringify({ data: [] })); return; }
    let text = ''; for await (const chunk of request) text += chunk;
    const body = JSON.parse(text); requests.push(body);
    const prompt = JSON.stringify(body.messages.filter((message: { role: string }) => message.role === 'user'));
    const completed = body.messages.some((message: { role: string }) => message.role === 'tool');
    if (completed || prompt.includes('INTERACTIVE_PROBE')) {
      send(response, { role: 'assistant', content: '实际执行结束' }, 'stop'); return;
    }
    const needsInput = prompt.includes('NEEDS_INPUT');
    const toolName = needsInput ? 'ask_user_question' : 'pwsh';
    const args = needsInput ? { questions: [{ id: 'missing', question: '需要哪个目录？' }] }
      : { command: prompt.includes('TOOL_FAILURE') ? "Write-Error '真实脚本执行失败'" : "Set-Content -LiteralPath './automation-proof.txt' -Value 'AUTOMATION_RAN' -Encoding UTF8; Write-Output 'AUTOMATION_RAN'", timeout: 10 };
    const run = () => send(response, { role: 'assistant', tool_calls: [{ index: 0, id: `call-${requests.length}`, type: 'function', function: { name: toolName, arguments: JSON.stringify(args) } }] }, 'tool_calls');
    if (requests.length === 1) releaseFirst = run; else run();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = mkdtempSync(join(tmpdir(), 'automation-powershell-'));
  const config = join(root, 'config.json');
  writeFileSync(config, JSON.stringify({ provider: 'custom', customProviderId: 'fixture', customProviders: [{ id: 'fixture', name: '本机模型', protocol: 'openai', baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, apiKey: 'fixture', model: 'fixture' }] }));
  const h = await launchApp({ aiConfigPath: config, compactWindow: { enabled: false } });
  try {
    await openAiPane(h.win);
    await expect(h.win.getByRole('button', { name: '新建对话', exact: true })).toBeEnabled({ timeout: 30000 });
    const guide = h.win.getByRole('dialog', { name: '今日待办', exact: true });
    if (await guide.isVisible()) await guide.getByRole('button', { name: '关闭', exact: true }).click();
    await h.win.evaluate(() => { location.hash = '/settings'; });
    const settings = h.win.getByRole('dialog', { name: '设置', exact: true });
    await settings.getByRole('button', { name: 'AI 文件与技能', exact: true }).click();
    const mode = settings.getByLabel('PowerShell 执行方式', { exact: true });
    await expect(mode).toHaveValue('sandbox');
    await mode.selectOption('direct');
    await expect(settings).toContainText('当前 Windows 用户的文件系统与网络权限');
    await settings.screenshot({ path: test.info().outputPath('powershell-execution-settings.png') });
    await settings.getByRole('button', { name: '保存访问设置', exact: true }).click();
    await expect(settings.getByRole('status')).toContainText('下一条命令生效');
    await h.win.reload();
    await h.win.evaluate(() => { location.hash = '/settings'; });
    await settings.getByRole('button', { name: 'AI 文件与技能', exact: true }).click();
    await expect(mode).toHaveValue('direct');
    await settings.getByRole('button', { name: '关闭', exact: true }).click();
    await openAiPane(h.win);
    const ids = await h.win.evaluate(async () => {
      const result: string[] = [];
      for (const prompt of ['EXECUTE_NOW', 'NEEDS_INPUT', 'TOOL_FAILURE', 'NEEDS_APPROVAL']) {
        const item = await window.todoList.automation.save({ name: prompt, prompt, permissionPreset: prompt === 'NEEDS_APPROVAL' ? 'workspace-write' : 'danger-full-access', enabled: false, timezone: 'Asia/Shanghai', schedule: { kind: 'interval', minutes: 60 } });
        if (!item.ok) throw Error(item.message); result.push(item.data.id);
      }
      return result;
    });
    await h.win.getByRole('button', { name: '自动化', exact: true }).click();
    const panel = h.win.getByRole('dialog', { name: '自动化管理', exact: true });
    await panel.getByRole('button', { name: '立即执行 EXECUTE_NOW', exact: true }).click();
    await expect.poll(() => !!releaseFirst).toBe(true);
    await expect(panel).toContainText('最近执行：执行中');
    await expect(panel.getByRole('button', { name: '新建', exact: true })).toBeEnabled();
    expect(JSON.stringify(requests[0].messages[0])).toContain('当前轮次：后台自动化执行');
    const duplicate = await h.win.evaluate(id => window.todoList.automation.run(id), ids[0]);
    expect(duplicate.ok).toBe(false);
    releaseFirst!(); releaseFirst = undefined;
    const runs = async () => {
      const result = await h.win.evaluate(() => window.todoList.automation.list());
      if (!result.ok) throw Error(result.message); return result.data.runs;
    };
    await expect.poll(async () => (await runs()).find(run => run.automationId === ids[0])?.status).toBe('succeeded');
    expect(readFileSync(join(h.dataDir, 'ai-workspace', 'automation-proof.txt'), 'utf8')).toContain('AUTOMATION_RAN');
    await expect(panel).toContainText('最近执行：成功');
    for (let index = 1; index < ids.length; index++) {
      const started = await h.win.evaluate(id => window.todoList.automation.run(id), ids[index]);
      expect(started.ok).toBe(true);
      await expect.poll(async () => (await runs()).find(run => run.automationId === ids[index])?.status, { timeout: 12000 }).toBe('failed');
    }
    const actualRuns = await runs();
    expect(actualRuns.find(run => run.automationId === ids[1])?.result).toContain('信息不完整');
    expect(actualRuns.find(run => run.automationId === ids[2])?.result).toContain('真实脚本执行失败');
    expect(actualRuns.find(run => run.automationId === ids[3])?.result).toContain('额外确认');
    await expect(panel).toContainText('最近执行：失败');
    await panel.screenshot({ path: test.info().outputPath('automation-actual-outcomes.png') });
    const successful = actualRuns.find(run => run.automationId === ids[0])!;
    const history = await h.win.evaluate(id => window.todoList.conversation.history(id), successful.conversationId!);
    expect(history.ok && history.data.turns.some(turn => turn.type === 'tool' && turn.name === 'pwsh' && turn.ok)).toBe(true);
    const reply = await h.win.evaluate(id => window.todoList.ai.ask({ conversationId: id, prompt: 'INTERACTIVE_PROBE' }), successful.conversationId!);
    expect(reply.ok).toBe(true);
    expect(JSON.stringify(requests.at(-1)?.messages[0])).not.toContain('当前轮次：后台自动化执行');
  } finally { releaseFirst?.(); await h.app.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); rmSync(root, { recursive: true, force: true }); }
});
