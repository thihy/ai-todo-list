import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, writeFileSync, rmSync, cpSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { launchApp } from './helpers';

test('pet talks continuously, delegates work, switches character and delivers results', async () => {
  test.setTimeout(120000);
  const root = mkdtempSync(join(tmpdir(), 'pet-dialogue-'));
  let releaseWorker: (() => void) | undefined;
  let workerStarted = false;
  const requests: string[] = [];
  const contexts: string[] = [];
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST') { response.writeHead(200, { 'Content-Type': 'application/json' }); response.end('{"data":[]}'); return; }
    let body = ''; for await (const chunk of request) body += chunk;
    const parsed = JSON.parse(body) as { tools?: Array<{ function: { name: string } }>; messages: Array<{ role: string; content: string | Array<{ text?: string }>; tool_calls?: unknown[]; tool_call_id?: string }> };
    const messages = parsed.messages;
    contexts.push(JSON.stringify(messages));
    const content = (value: typeof messages[number]['content']) => typeof value === 'string' ? value : value?.map(part => part.text ?? '').join('') ?? '';
    const worker = messages.some(m => m.role === 'system' && content(m.content).includes('你是桌宠的后台执行 Agent'));
    const last = messages.at(-1)!;
    const latestUser = [...messages].reverse().find(m => m.role === 'user');
    const latest = content(latestUser?.content ?? '');
    requests.push(`${worker ? 'worker' : 'main'}:${latest}`);
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const frame = (delta: unknown, finish: string | null = null) => response.write(`data: ${JSON.stringify({ id: 'pet-fixture', model: 'pet-test', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
    if (worker && last.role === 'user') {
      expect(parsed.tools?.some(t => t.function.name === 'pet_report')).toBe(true);
      expect(parsed.tools?.some(t => t.function.name === 'pet_work_accept')).toBe(false);
      expect(parsed.tools?.some(t => t.function.name === 'write')).toBe(false);
      workerStarted = true;
      await new Promise<void>(resolve => { releaseWorker = resolve; });
      frame({ role: 'assistant', tool_calls: [{ index: 0, id: 'ask-range', type: 'function', function: { name: 'ask_user_question', arguments: JSON.stringify({ questions: [{ id: 'range', question: '整理哪个时间范围？' }] }) } }] });
      frame({}, 'tool_calls');
    } else if (worker && last.tool_call_id === 'ask-range') {
      frame({ role: 'assistant', tool_calls: [{ index: 0, id: 'report-one', type: 'function', function: { name: 'pet_report', arguments: JSON.stringify({ kind: 'ready', text: '复盘提纲已整理：成果、问题、下一步。' }) } }] });
      frame({}, 'tool_calls');
    } else if (!worker && last.role === 'user' && latest.includes('整理复盘提纲')) {
      const start = latest.indexOf('[pet-agent:user-message:v1] ');
      const envelope = JSON.parse(latest.slice(start + '[pet-agent:user-message:v1] '.length));
      frame({ role: 'assistant', tool_calls: [{ index: 0, id: 'accept-one', type: 'function', function: { name: 'pet_work_accept', arguments: JSON.stringify({ messageId: envelope.messageId, text: envelope.text, title: '整理复盘提纲', scope: '整理复盘提纲', tools: ['ask_user_question'] }) } }] });
      frame({}, 'tool_calls');
    } else {
      frame({ role: 'assistant', content: worker ? '工作结果已报告。' : last.role === 'tool' ? '已交给后台处理，我们可以继续聊。' : '你好，我一直在这里。' }); frame({}, 'stop');
    }
    response.end('data: [DONE]\n\n');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const config = join(root, 'connection.json');
  writeFileSync(config, JSON.stringify({ provider: 'custom', customProviderId: 'pet-test', customProviders: [{ id: 'pet-test', name: 'Local fixture', protocol: 'openai', baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, apiKey: 'fixture', model: 'pet-test' }] }));
  let handle: Awaited<ReturnType<typeof launchApp>> | undefined;
  try {
    handle = await launchApp({ aiConfigPath: config, compactWindow: { enabled: false } });
    await handle.win.waitForFunction(() => !!window.todoList?.pet);
    await expect.poll(() => handle!.win.evaluate(async () => (await window.todoList.app.startupGet()).ok), { timeout: 15000 }).toBe(true);
    const result = await handle.win.evaluate(() => window.todoList.pet.configure({ enabled: true, panelOpen: true }));
    expect(result.ok).toBe(true);
    await expect.poll(() => handle!.app.windows().some(w => w.url().includes('pet.html')), { timeout: 15000 }).toBe(true);
    const pet = handle.app.windows().find(w => w.url().includes('pet.html'))!;
    const errors: string[] = []; pet.on('pageerror', e => errors.push(e.message));
    const input = pet.getByRole('textbox', { name: '发送给桌宠的消息' });
    await expect(input).toBeVisible({ timeout: 15000 });
    await input.fill('帮我整理复盘提纲'); await input.press('Enter');
    await expect.poll(() => workerStarted, { timeout: 20000 }).toBe(true);
    await expect(pet.getByRole('log').getByText('已交给后台处理，我们可以继续聊。', { exact: true })).toBeVisible({ timeout: 20000 });
    await input.fill('你好'); await input.press('Enter');
    await expect(pet.getByRole('log').getByText('你好，我一直在这里。', { exact: true })).toBeVisible({ timeout: 20000 });
    expect(releaseWorker).toBeDefined(); releaseWorker!();
    await expect(pet.getByText('整理哪个时间范围？', { exact: true })).toBeVisible({ timeout: 20000 });
    await pet.getByLabel('整理哪个时间范围？：补充回答', { exact: true }).fill('最近一年');
    await pet.getByRole('button', { name: '提交回答', exact: true }).click();
    await expect(pet.getByRole('log').getByText('复盘提纲已整理：成果、问题、下一步。', { exact: true })).toBeVisible({ timeout: 20000 });
    const before = await pet.evaluate(() => window.todoList.pet.snapshot());
    expect(before.ok && before.data.works[0].status).toBe('ready');
    await pet.screenshot({ path: 'artifacts/pet-dialogue-cat.png' });
    await pet.getByLabel('选择桌宠').selectOption('dog');
    await expect(pet.getByText('和小狗聊聊', { exact: true })).toBeVisible();
    await expect.poll(() => pet.evaluate(() => {
      const canvas = document.querySelector('canvas'); if (!canvas) return false;
      return canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some((v, i) => i % 4 === 3 && v > 0);
    })).toBe(true);
    const samples = await pet.evaluate(async () => {
      const values: number[] = [];
      for (let index = 0; index < 12; index++) {
        const canvas = document.querySelector('canvas')!;
        const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
        let alpha = 0; for (let i = 3; i < data.length; i += 4) if (data[i] > 35) alpha++;
        values.push(alpha); await new Promise(resolve => setTimeout(resolve, 100));
      }
      return values;
    });
    expect(Math.min(...samples)).toBeGreaterThan(1000);
    await pet.screenshot({ path: 'artifacts/pet-dialogue-dog.png' });
    const originalBounds = await handle.app.evaluate(({ BrowserWindow, screen }) => {
      const state = globalThis as typeof globalThis & { __petCursor?: { x: number; y: number }; __petOriginalCursor?: typeof screen.getCursorScreenPoint };
      const area = screen.getPrimaryDisplay().workArea;
      state.__petCursor = { x: area.x + 100, y: area.y + 100 };
      state.__petOriginalCursor = screen.getCursorScreenPoint;
      screen.getCursorScreenPoint = () => ({ ...state.__petCursor! });
      return BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('pet.html'))!.getBounds();
    });
    expect((await pet.evaluate(() => window.todoList.pet.drag(true))).ok).toBe(true);
    await handle.app.evaluate(() => { const state = globalThis as typeof globalThis & { __petCursor: { x: number; y: number } }; state.__petCursor.x -= 50; state.__petCursor.y -= 30; });
    await expect.poll(() => handle!.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('pet.html'))!.getBounds().x)).toBeLessThan(originalBounds.x);
    expect((await pet.evaluate(() => window.todoList.pet.drag(false))).ok).toBe(true);
    await handle.app.evaluate(({ screen }) => { const state = globalThis as typeof globalThis & { __petOriginalCursor: typeof screen.getCursorScreenPoint }; screen.getCursorScreenPoint = state.__petOriginalCursor; });
    await pet.getByRole('button', { name: '收起对话' }).click();
    await expect(input).not.toBeVisible();
    await pet.getByRole('button', { name: '打开或收起 AI Pet 对话' }).focus();
    await pet.keyboard.press('Enter'); await expect(input).toBeVisible();
    const after = await pet.evaluate(() => window.todoList.pet.snapshot());
    expect(after.ok && before.ok && after.data.conversationId === before.data.conversationId).toBe(true);
    expect(errors).toEqual([]); expect(requests.some(r => r.startsWith('worker:'))).toBe(true);
    // Snapshot settled SQLite/WAL and SDK history into a second isolated installation.
    const backup = join(root, 'backup'); cpSync(handle.dataDir, backup, { recursive: true });
    await handle.app.close(); handle = undefined;
    handle = await launchApp({ aiConfigPath: config, compactWindow: { enabled: false } }, async dataDir => { cpSync(backup, dataDir, { recursive: true }); });
    await expect.poll(() => handle!.app.windows().some(w => w.url().includes('pet.html'))).toBe(true);
    const restored = handle.app.windows().find(w => w.url().includes('pet.html'))!;
    await expect(restored.getByText('和小狗聊聊', { exact: true })).toBeVisible();
    await expect(restored.getByRole('log').getByText('复盘提纲已整理：成果、问题、下一步。', { exact: true })).toBeVisible();
    const state = await restored.evaluate(() => window.todoList.pet.snapshot());
    expect(state.ok && before.ok && state.data.conversationId === before.data.conversationId).toBe(true);
    expect(state.ok && state.data.works).toHaveLength(1);
    await restored.getByRole('textbox', { name: '发送给桌宠的消息' }).fill('继续聊聊');
    await restored.getByRole('textbox', { name: '发送给桌宠的消息' }).press('Enter');
    await expect.poll(() => requests.at(-1)?.includes('继续聊聊')).toBe(true);
    expect(contexts.at(-1)).toContain('帮我整理复盘提纲');
    expect(contexts.at(-1)).toContain('复盘提纲已整理');
  } finally {
    releaseWorker?.(); await handle?.app.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); rmSync(root, { recursive: true, force: true });
  }
});
