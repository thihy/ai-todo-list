import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { launchApp, openAiPane } from './helpers';

test('the assistant keeps its dragged pixel width as the window gets wider', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    const resize = (width: number) => app.evaluate(({ BrowserWindow }, width) => {
      BrowserWindow.getAllWindows().find(window => !window.webContents.getURL().endsWith('#/compact'))!.setContentSize(width, 760);
    }, width);
    await resize(1280);
    await openAiPane(win);
    const panel = win.locator('.ai-panel');
    const width = () => panel.evaluate(element => element.getBoundingClientRect().width);
    await expect.poll(width).toBe(384);
    const divider = (await win.getByRole('separator', { name: '拖动调整宽度' }).last().boundingBox())!;
    await win.mouse.move(divider.x + divider.width / 2, divider.y + divider.height / 2);
    await win.mouse.down();
    await win.mouse.move(divider.x + divider.width / 2 - 40, divider.y + divider.height / 2);
    await win.mouse.up();
    await expect.poll(width).toBe(424);
    await resize(1650);
    await expect.poll(() => win.evaluate(() => window.innerWidth)).toBeGreaterThan(1450);
    await expect.poll(width).toBe(424);
    await win.reload();
    await expect.poll(width).toBe(424);
  } finally { await app.close(); }
});

test('Auto approval shows the actual PowerShell command and workspace before any execution', async () => {
  test.setTimeout(60_000);
  const command = "Write-Output 'approval-probe'";
  const server = createServer(async (req, res) => {
    if (req.method === 'GET') { res.end(JSON.stringify({ data: [] })); return; }
    let body = '';
    for await (const chunk of req) body += chunk;
    const request = JSON.parse(body);
    const calling = request.tools?.length && !request.messages.some((message: { role: string }) => message.role === 'tool');
    const delta = calling
      ? { role: 'assistant', tool_calls: [{ index: 0, id: 'approval-probe', type: 'function', function: { name: 'pwsh', arguments: JSON.stringify({ command, description: '读取诊断信息' }) } }] }
      : { role: 'assistant', content: request.tools?.length ? '已跳过命令' : '无有效自动判断' };
    const chunk = (delta: unknown, finish: string | null) => `data: ${JSON.stringify({
      id: 'approval-test', object: 'chat.completion.chunk', model: 'approval-test', created: 1,
      choices: [{ index: 0, delta, finish_reason: finish }],
    })}\n\n`;
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(chunk(delta, null) + chunk({}, calling ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const { app, win, dataDir } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await openAiPane(win);
    await expect(win.getByRole('button', { name: '新建对话', exact: true })).toBeEnabled({ timeout: 30_000 });
    await win.evaluate(async port => {
      await window.todoList.settings.set({ provider: 'custom', customProviderId: 'approval-test', customProviders: [{
        id: 'approval-test', name: 'Approval test', protocol: 'openai', baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'test', model: 'approval-test',
      }] });
      const conv = await window.todoList.conversation.create({ title: '授权测试' });
      if (!conv.ok) throw Error(conv.message);
      await window.todoList.aiPermissionPreset.set({ conversationId: conv.data.conversation.id, preset: 'auto' });
      localStorage.setItem('approval-test-conversation', conv.data.conversation.id);
    }, port);
    await win.reload();
    await openAiPane(win);
    await expect(win.getByText('授权测试', { exact: true })).toBeVisible();
    await win.evaluate(() => {
      const conversationId = localStorage.getItem('approval-test-conversation')!;
      void window.todoList.ai.ask({ conversationId, prompt: '检查 PowerShell 诊断。' });
    });
    const dialog = win.getByRole('dialog', { name: '授权 · 运行 PowerShell', exact: true });
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    await expect(dialog.getByText(/Auto 返回了无效判断/)).toBeVisible();
    await expect(dialog.locator('pre').first()).toHaveText(command);
    await expect(dialog.locator('.aipane__approval-cwd code')).toContainText(dataDir);
    await expect(dialog.getByRole('button', { name: '本次允许', exact: true })).toBeEnabled();
    await dialog.screenshot({ path: test.info().outputPath('powershell-approval.png') });
    await dialog.getByRole('button', { name: '不允许', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(win.getByText('已跳过命令', { exact: true })).toBeVisible();
    const toolResult = await win.evaluate(async () => {
      const conversationId = localStorage.getItem('approval-test-conversation')!;
      const history = await window.todoList.conversation.history(conversationId);
      if (!history.ok) throw Error(history.message);
      return history.data.turns.find(turn => turn.type === 'tool' && turn.name === 'pwsh');
    });
    expect(toolResult).toMatchObject({ ok: false });
    expect(JSON.stringify(toolResult)).toContain('APPROVAL_REJECTED');
  } finally {
    await app.close();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
