import { test, expect } from '@playwright/test';
import { createServer, type ServerResponse } from 'node:http';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchApp, createConversation, openAiPane } from './helpers';

test('Pi compacts between tool turns and the frontend reports its actual lifecycle', async () => {
  test.setTimeout(60000);
  let summary: ServerResponse | undefined, mainRequests = 0;
  const requests: Array<{ messages: Array<{ role: string; content: unknown }>; max_tokens?: number; max_completion_tokens?: number }> = [];
  const frame = (response: ServerResponse, content: string) => {
    response.write(`data: ${JSON.stringify({ id: 'ctx', model: 'fixture', choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] })}\n\n`);
    response.write(`data: ${JSON.stringify({ id: 'ctx', model: 'fixture', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 1000, completion_tokens: 10, total_tokens: 1010 } })}\n\n`);
    response.end('data: [DONE]\n\n');
  };
  const server = createServer(async (request, response) => {
    if (request.method === 'GET') { response.end(JSON.stringify({ data: [] })); return; }
    let body = ''; for await (const chunk of request) body += chunk;
    const payload = JSON.parse(body);
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    if (JSON.stringify(payload.messages[0]).includes('context summarization assistant')) { summary = response; return; }
    requests.push(payload);
    if (++mainRequests === 3) {
      response.write(`data: ${JSON.stringify({ id: 'ctx', model: 'fixture', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'native-context-pair', type: 'function', function: { name: 'todo_list', arguments: '{"limit":1}' } }] }, finish_reason: null }] })}\n\n`);
      response.write(`data: ${JSON.stringify({ id: 'ctx', model: 'fixture', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 205000, completion_tokens: 10, total_tokens: 205010 } })}\n\n`);
      response.end('data: [DONE]\n\n');
    } else frame(response, mainRequests === 1 ? 'B_HISTORY' : mainRequests === 2 ? 'D_HISTORY' : 'NATIVE_E_FINAL');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = mkdtempSync(join(tmpdir(), 'native-pi-context-'));
  const config = join(root, 'config.json');
  writeFileSync(config, JSON.stringify({ provider: 'custom', customProviderId: 'ctx', customProviders: [{ id: 'ctx', name: 'Local fixture', protocol: 'openai', baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, apiKey: 'fixture', model: 'fixture' }] }));
  const h = await launchApp({ aiConfigPath: config, compactWindow: { enabled: false } });
  try {
    await createConversation(h.win, 'Pi 原生上下文验收'); await openAiPane(h.win);
    const guide = h.win.getByRole('dialog', { name: '今日待办', exact: true });
    if (await guide.isVisible()) await guide.getByRole('button', { name: '关闭', exact: true }).click();
    const input = h.win.getByRole('textbox', { name: '向 AI 提问' });
    await input.fill('A_HISTORY'); await input.press('Enter');
    await expect(h.win.getByText('B_HISTORY', { exact: true })).toBeVisible();
    await expect(h.win.getByRole('button', { name: '停止生成', exact: true })).toHaveCount(0);
    await input.fill('C_HISTORY '.repeat(10000)); await input.press('Enter');
    await expect(h.win.getByText('D_HISTORY', { exact: true })).toBeVisible();
    await expect(h.win.getByRole('button', { name: '停止生成', exact: true })).toHaveCount(0);
    // Update the existing conversation through the real settings editor. A stale
    // 25,600-token reserve would miss the new model's 204,800-token threshold.
    await h.win.evaluate(() => { location.hash = '/settings'; });
    const settings = h.win.getByRole('dialog', { name: '设置', exact: true });
    await settings.getByLabel('上下文上限（token）', { exact: true }).fill('256000');
    await settings.getByLabel('最大输出长度（token）', { exact: true }).fill('16384');
    await settings.getByRole('button', { name: '保存', exact: true }).click();
    await expect(settings.getByRole('button', { name: '保存', exact: true })).toBeDisabled();
    await settings.getByRole('button', { name: '关闭', exact: true }).click();
    await openAiPane(h.win);
    await input.fill('E_CURRENT_REQUEST'); await input.press('Enter');
    await expect.poll(() => !!summary).toBe(true);
    const footer = h.win.getByLabel('上下文用量', { exact: true });
    const timeline = h.win.getByRole('log').locator('.ai-compaction-notice');
    await expect(timeline.filter({ hasText: '开始压缩上下文' })).toHaveCount(1);
    await expect(timeline.first().locator('time')).toHaveText(/\d{2}:\d{2}:\d{2}/);
    await expect(footer).not.toContainText('Pi 压缩');
    await expect(footer).toContainText('/ 256.0k');
    expect(requests[2].max_completion_tokens ?? requests[2].max_tokens).toBe(16384);
    expect(mainRequests).toBe(3);
    await h.win.locator('.statusbar').screenshot({ path: test.info().outputPath('native-compacting.png') });
    frame(summary!, 'F_NATIVE_SUMMARY');
    await expect(h.win.getByText('NATIVE_E_FINAL', { exact: true })).toBeVisible();
    await expect(timeline.filter({ hasText: '压缩结束' })).toHaveCount(1);
    await expect(timeline.last()).toContainText(/耗时 .* 秒/);
    const recordedTimes = await timeline.locator('time').allTextContents();
    await expect(footer).not.toContainText('Pi 压缩已生效');
    await expect(footer).not.toContainText('下次发送');
    expect(mainRequests).toBe(4);
    const wire = JSON.stringify(requests.at(-1));
    for (const value of ['F_NATIVE_SUMMARY', 'C_HISTORY', 'E_CURRENT_REQUEST', 'native-context-pair']) expect(wire).toContain(value);
    expect(wire).not.toContain('A_HISTORY');
    expect(wire).toContain('"tool_call_id":"native-context-pair"');
    expect(wire).not.toContain('ui-context-compaction');
    await h.win.reload(); await openAiPane(h.win);
    await expect(h.win.getByText('NATIVE_E_FINAL', { exact: true })).toBeVisible();
    await expect(h.win.getByRole('log').getByText('A_HISTORY', { exact: true })).toBeVisible();
    await expect(timeline).toHaveCount(2);
    expect(await timeline.locator('time').allTextContents()).toEqual(recordedTimes);
    const row = h.win.locator('[data-tool="todo_list"] .ai-disclosure');
    const title = await row.locator('[data-disclosure-header]').boundingBox();
    const arrow = await row.locator('[data-disclosure-toggle]').boundingBox();
    expect(arrow!.x - title!.x - title!.width).toBeGreaterThanOrEqual(0);
    expect(arrow!.x - title!.x - title!.width).toBeLessThanOrEqual(8);
    await row.locator('[data-disclosure-toggle]').click();
    await expect(row.locator('[data-disclosure-toggle]')).toHaveAttribute('aria-expanded', 'true');
    await row.locator('[data-disclosure-toggle]').click();
    await h.win.getByRole('log').screenshot({ path: test.info().outputPath('compaction-chat-timeline.png') });
  } finally { await h.app.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); rmSync(root, { recursive: true, force: true }); }
});
