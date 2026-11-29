import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchApp, openAiPane, createConversation } from './helpers';

test('reasoning and tool rows remain aligned at narrow assistant widths', async () => {
  test.setTimeout(90000);
  const root = mkdtempSync(join(tmpdir(), 'ai-visual-'));
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST') { res.end('{"data":[]}'); return; }
    let raw = ''; for await (const part of req) raw += part;
    const request = JSON.parse(raw);
    const tool = request.messages.at(-1)?.role === 'tool';
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const frame = (delta: unknown, finish_reason: string | null = null) => res.write(`data: ${JSON.stringify({ id: 'visual', model: 'visual', choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
    if (!tool) {
      frame({ role: 'assistant', content: '<think>用户希望查看任务统计。我会先读取真实任务数据，保留用户现有任务，不创建或删除任何项目。这里是一段用于验证窄面板截断行为的较长思考预览。</think>' });
      frame({ tool_calls: [{ index: 0, id: 'stats', type: 'function', function: { name: 'todo_stats', arguments: '{}' } }] });
      frame({}, 'tool_calls');
    } else {
      frame({ role: 'assistant', content: '## 检查结果\n\n已读取任务统计。\n\n- 任务数据保持不变\n- 工具调用已完成\n\n```ts\nconst verified = true;\n```' });
      frame({}, 'stop');
    }
    res.end('data: [DONE]\n\n');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const config = join(root, 'config.json');
  writeFileSync(config, JSON.stringify({ provider: 'custom', customProviderId: 'visual', customProviders: [{ id: 'visual', name: 'Visual fixture', protocol: 'openai', baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'fixture', model: 'visual' }] }));
  const handle = await launchApp({ aiConfigPath: config, compactWindow: { enabled: false } });
  try {
    await createConversation(handle.win, '视觉验收');
    await openAiPane(handle.win);
    await handle.win.getByRole('textbox', { name: '向 AI 提问' }).fill('查看任务统计并解释结果');
    await handle.win.getByRole('textbox', { name: '向 AI 提问' }).press('Enter');
    await expect(handle.win.getByRole('log').getByText('已读取任务统计。', { exact: true })).toBeVisible();
    const reasoning = handle.win.getByRole('button', { name: '思考过程', exact: true });
    await expect(reasoning).toBeVisible();
    for (const width of [280, 380, 520]) {
      await handle.win.locator('.aipane').evaluate((el, width) => { const panel = el as HTMLElement; panel.style.width = `${width}px`; panel.style.minWidth = `${width}px`; panel.style.maxWidth = `${width}px`; }, width);
      expect((await handle.win.locator('.aipane').boundingBox())!.width).toBeLessThanOrEqual(width + 1);
      const box = await reasoning.boundingBox();
      expect(box!.height).toBeLessThan(30);
      await handle.win.locator('.aipane').screenshot({ path: test.info().outputPath(`assistant-${width}-collapsed.png`) });
    }
    await reasoning.click();
    await expect(reasoning).toHaveAttribute('aria-expanded', 'true');
    await handle.win.locator('.aipane').screenshot({ path: test.info().outputPath('assistant-reasoning-expanded.png') });
    await reasoning.click();
    await expect(reasoning).toHaveAttribute('aria-expanded', 'false');
  } finally { await handle.app.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); rmSync(root, { recursive: true, force: true }); }
});
