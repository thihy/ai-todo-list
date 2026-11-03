import { test, expect } from '@playwright/test';
import { createServer, type ServerResponse } from 'node:http';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchApp, createConversation, openAiPane } from './helpers';

test('an empty length stop ends waiting, shows the cause and pauses queued messages', async () => {
  test.setTimeout(60000);
  let reply: ServerResponse | undefined;
  let requests = 0;
  const server = createServer(async (request, response) => {
    if (request.method === 'GET') { response.end(JSON.stringify({ data: [] })); return; }
    for await (const _chunk of request) { /* consume local fixture input */ }
    requests++; reply = response;
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write(`data: ${JSON.stringify({ id: 'empty', model: 'fixture', choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }] })}\n\n`);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = mkdtempSync(join(tmpdir(), 'empty-response-'));
  const config = join(root, 'config.json');
  writeFileSync(config, JSON.stringify({ provider: 'custom', customProviderId: 'empty', customProviders: [{ id: 'empty', name: 'Local fixture', protocol: 'openai', baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, apiKey: 'fixture', model: 'fixture' }] }));
  const h = await launchApp({ aiConfigPath: config, compactWindow: { enabled: false } });
  try {
    await createConversation(h.win, '空回复错误验收'); await openAiPane(h.win);
    const guide = h.win.getByRole('dialog', { name: '今日待办', exact: true });
    if (await guide.isVisible()) await guide.getByRole('button', { name: '关闭', exact: true }).click();
    const input = h.win.getByRole('textbox', { name: '向 AI 提问' });
    await input.fill('继续绘图'); await input.press('Enter');
    await expect(h.win.getByText('等待 AI 回复…', { exact: true })).toBeVisible();
    await expect.poll(() => !!reply).toBe(true);
    await input.fill('后续消息'); await input.press('Enter');
    await expect(h.win.getByLabel('消息队列', { exact: true }).locator('.aipane__queue-item')).toHaveCount(1);
    reply!.write(`data: ${JSON.stringify({ id: 'empty', model: 'fixture', choices: [{ index: 0, delta: {}, finish_reason: 'length' }] })}\n\n`);
    reply!.end('data: [DONE]\n\n');
    await expect(h.win.getByRole('alert').filter({ hasText: '模型达到长度限制' })).toBeVisible();
    await expect(h.win.getByText('等待 AI 回复…', { exact: true })).toHaveCount(0);
    await expect(h.win.getByRole('button', { name: '停止生成', exact: true })).toHaveCount(0);
    await expect(h.win.getByLabel('消息队列', { exact: true }).getByText('已暂停', { exact: true })).toBeVisible();
    // History refresh used to erase the error immediately after completion.
    await h.win.reload(); await openAiPane(h.win);
    await expect(h.win.getByRole('alert').filter({ hasText: '模型达到长度限制' })).toBeInViewport();
    expect(requests).toBe(1);
    await h.win.locator('.aipane').screenshot({ path: test.info().outputPath('empty-response-error.png') });
  } finally { await h.app.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); rmSync(root, { recursive: true, force: true }); }
});

test('waiting status and SVG queue controls reflect actual response activity', async () => {
  test.setTimeout(90000);
  let reply: ServerResponse | undefined;
  const frame = (delta: unknown, finish_reason: string | null = null) => reply!.write(`data: ${JSON.stringify({ id: 'queue-fixture', object: 'chat.completion.chunk', model: 'queue-fixture', choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
  const server = createServer((request, response) => {
    void (async () => {
      if (request.method === 'GET') { response.end(JSON.stringify({ data: [] })); return; }
      for await (const _chunk of request) { /* consume fixture input */ }
      reply = response;
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      frame({ role: 'assistant' });
    })();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const root = mkdtempSync(join(tmpdir(), 'queue-visual-'));
  const config = join(root, 'config.json');
  writeFileSync(config, JSON.stringify({ provider: 'custom', customProviderId: 'queue', customProviders: [{ id: 'queue', name: 'Local fixture', protocol: 'openai', baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'fixture', model: 'queue-fixture' }] }));
  const h = await launchApp({ aiConfigPath: config, compactWindow: { enabled: false } });
  try {
    await createConversation(h.win, '输入区与队列验收');
    await openAiPane(h.win);
    const guide = h.win.getByRole('dialog', { name: '今日待办', exact: true });
    if (await guide.isVisible()) await guide.getByRole('button', { name: '关闭', exact: true }).click();
    const input = h.win.getByRole('textbox', { name: '向 AI 提问' });
    await input.fill('检查当前绘图的布局'); await input.press('Enter');
    await expect.poll(() => !!reply).toBe(true);
    await expect(h.win.getByText('等待 AI 回复…', { exact: true })).toBeVisible();
    await expect(h.win.getByText('思考中…', { exact: true })).toHaveCount(0);
    await expect(h.win.getByLabel('实际执行状态')).toHaveCount(0);
    await expect(h.win.getByLabel('消息发送方式')).toHaveCount(0);
    await input.fill('调整模块间距，让分支结构更清晰'); await input.press('Enter');
    await input.fill('检查连线标签，避免遮挡节点与其他文字'); await input.press('Enter');
    const queue = h.win.getByLabel('消息队列', { exact: true });
    await expect(queue.locator('.aipane__queue-item')).toHaveCount(2);
    await queue.getByRole('button', { name: '暂停队列', exact: true }).click();
    await expect(queue.getByText('已暂停', { exact: true })).toBeVisible();
    await queue.getByRole('button', { name: '编辑排队消息 1', exact: true }).click();
    await queue.getByRole('textbox', { name: '编辑排队消息 1', exact: true }).fill('增加模块间距，保留分支与汇聚关系');
    await queue.getByRole('button', { name: '保存排队消息 1', exact: true }).click();
    for (const width of [340, 520]) {
      await h.win.locator('.aipane').evaluate((element, width) => Object.assign((element as HTMLElement).style, { width: `${width}px`, minWidth: `${width}px`, maxWidth: `${width}px` }), width);
      const bounds = await queue.boundingBox();
      for (const button of await queue.getByRole('button').all()) {
        expect(await button.locator('svg').count()).toBeGreaterThan(0);
        const box = await button.boundingBox();
        expect(box!.x + box!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width + 1);
      }
      await h.win.locator('.aipane').screenshot({ path: test.info().outputPath(`queue-${width}.png`) });
    }
    await queue.getByRole('button', { name: '待发送消息', exact: true }).click();
    await expect(queue.locator('.aipane__queue-item')).toHaveCount(0);
    await queue.getByRole('button', { name: '待发送消息', exact: true }).click();
    await expect(queue.locator('.aipane__queue-item')).toHaveCount(2);
    await queue.getByRole('button', { name: '移除排队消息 2', exact: true }).click();
    await expect(queue.locator('.aipane__queue-item')).toHaveCount(1);
    frame({ reasoning_content: Array.from({ length: 18 }, (_, i) => `第 ${i + 1} 行：基于模块关系分析布局。`).join('\n') });
    const thinking = h.win.locator('[data-variant="think"][data-state="running"]');
    await expect(thinking).toBeVisible();
    const toggle = thinking.getByRole('button', { name: '正在思考', exact: true });
    const preview = thinking.locator('[data-live-preview]');
    await expect(preview).toBeVisible();
    await expect.poll(() => preview.evaluate(element => getComputedStyle(element).animationName)).not.toBe('none');
    const positions = await toggle.evaluate(element => { const children = [...element.children]; return children.map(child => ({ left: child.getBoundingClientRect().left, right: child.getBoundingClientRect().right })); });
    expect(positions[2].left - positions[1].right).toBeGreaterThanOrEqual(0);
    expect(positions[2].left - positions[1].right).toBeLessThanOrEqual(8);
    await toggle.click();
    const body = thinking.getByRole('region', { name: '思考过程', exact: true });
    const assertTail = async () => {
      await expect.poll(() => body.evaluate(element => Math.abs(element.scrollHeight - element.clientHeight - element.scrollTop))).toBeLessThan(2);
      expect(await body.evaluate(element => element.clientHeight <= parseFloat(getComputedStyle(element).lineHeight) * 10 + 9)).toBe(true);
      expect(await body.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
    };
    await assertTail();
    frame({ reasoning_content: '\n第 19 行：检查新增的连线。\n第 20 行：核实最终布局。' });
    await expect(body).toContainText('第 20 行'); await assertTail();
    await thinking.screenshot({ path: test.info().outputPath('reasoning-expanded.png') });
    await toggle.click(); await expect(body).toHaveCount(0);
    await thinking.screenshot({ path: test.info().outputPath('reasoning-collapsed.png') });
    frame({ content: '已完成布局检查。' });
    await expect(h.win.locator('[data-variant="think"][data-state="ok"]')).toBeVisible();
    await expect(h.win.locator('[data-live-preview]')).toHaveCount(0);
    frame({}, 'stop'); reply!.end('data: [DONE]\n\n');
    await expect(h.win.getByText('已完成布局检查。', { exact: true })).toBeVisible();
    await expect(h.win.getByRole('button', { name: '停止生成', exact: true })).toHaveCount(0);
    await expect(queue.locator('.aipane__queue-item')).toHaveCount(1);
  } finally { await h.app.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); rmSync(root, { recursive: true, force: true }); }
});
