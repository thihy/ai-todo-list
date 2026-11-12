import { test, expect } from '@playwright/test';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { zstdCompressSync, constants } from 'node:zlib';
import { launchApp, openAiPane } from './helpers';

test('discovers a former conversation, imports it without a model key and deletes only on explicit request', async () => {
  const id = '01M00000000000000000000000'; let original = Buffer.alloc(0), source = '';
  const handle = await launchApp({}, async dataDir => {
    const dir = join(dataDir, 'dsh-sessions', '_no-cwd', id); await mkdir(dir, { recursive: true }); source = join(dir, 'session.v3.jsonl.zstd');
    const header = { type: 'session', version: 3, id, createdAt: 1735776000000, isSeeded: false, delegationDepth: 0 };
    const events = [
      { type: 'user/message', seq: 0, time: 1, data: { content: [{ type: 'text', text: '[todo-list:create-task:v1] {"intent":"create-task","localDate":"2025-01-02","text":"保留旧对话记录"}' }] } },
      { type: 'assistant/message', seq: 1, time: 2, data: { message: { content: [{ type: 'text', text: '这是一段真实的旧会话回答。' }] } } },
    ];
    const options = { params: { [constants.ZSTD_c_checksumFlag]: 1 } };
    original = Buffer.concat([zstdCompressSync(JSON.stringify(header) + '\n', options), zstdCompressSync(events.map(event => JSON.stringify(event)).join('\n') + '\n', options)]);
    await writeFile(source, original);
  });
  try {
    await openAiPane(handle.win);
    await expect(handle.win.getByRole('button', { name: '新建对话', exact: true })).toBeEnabled({ timeout: 30000 });
    const listed = await handle.win.evaluate(() => window.todoList.conversation.list({ limit: 50 }));
    if (!listed.ok) throw Error(listed.message);
    expect(listed.data.conversations).toEqual(expect.arrayContaining([expect.objectContaining({ id, title: '保留旧对话记录', createdAt: 1735776000000 })]));
    const history = await handle.win.evaluate(id => window.todoList.conversation.history(id), id);
    if (!history.ok) throw Error(history.message);
    expect(history.data.turns).toEqual([{ type: 'user', text: '保留旧对话记录', intent: 'create-task' }, { type: 'assistant', text: '这是一段真实的旧会话回答。' }]);
    expect(await readFile(source)).toEqual(original);
    // 1.1.0：导入的会话记录住在工作区的对话目录里。
    expect((await readdir(join(handle.dataDir, 'ai-workspace', 'conversations', Buffer.from(id).toString('base64url'), 'sessions'))).filter(name => name.endsWith('.jsonl'))).toHaveLength(1);
    await handle.win.reload(); await openAiPane(handle.win);
    const restored = await handle.win.evaluate(id => window.todoList.conversation.history(id), id);
    expect(restored.ok && restored.data.turns).toEqual(history.data.turns);
    const removed = await handle.win.evaluate(id => window.todoList.conversation.delete(id), id); expect(removed.ok).toBe(true);
    await expect(readFile(source)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally { await handle.app.close(); }
});
