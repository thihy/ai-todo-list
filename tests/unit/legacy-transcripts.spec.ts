import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { zstdCompressSync, constants } from 'node:zlib';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { LegacyTranscriptStore, importedEvents } from '../../src/main/ai/legacy-transcripts';
import { SdkSessionStorage } from '../../src/main/ai/sdk-session-storage';
import { CanvasImageStore } from '../../src/main/ai/image-store';
import { foldHistory } from '../../src/main/ai/runtime';
import { piHistoryEvents } from '../../src/main/ai/pi-events';
import { restoreHistoricalConversations } from '../../src/main/ai/restore-conversations';
import { ConversationRepo } from '../../src/main/db/conversation-repo';
import { openDb } from '../../src/main/db/schema';

let root: string, workspace: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'legacy-import-')); workspace = join(root, 'workspace'); await mkdir(workspace); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });
const event = (type: string, data: unknown, seq: number) => ({ type, data, seq, time: 100 + seq });
const user = (text = '历史问题', seq = 0) => event('user/message', { content: [{ type: 'text', text }] }, seq);
const assistant = (text = '历史回答', seq = 1) => event('assistant/message', { message: { content: [{ type: 'text', text }] } }, seq);
async function source(id: string, version: number, events: unknown[], compressed = false) {
  const dir = join(root, 'dsh-sessions', '_no-cwd', id); await mkdir(dir, { recursive: true });
  const path = join(dir, `session${version ? `.v${version}` : ''}.jsonl${compressed ? '.zstd' : ''}`);
  const header = JSON.stringify({ type: 'session', version, id, createdAt: 100, isSeeded: false, delegationDepth: 0 }) + '\n';
  const body = events.map(value => JSON.stringify(value)).join('\n') + '\n';
  // The original writer emits concatenated, independently compressed frames.
  const options = { params: { [constants.ZSTD_c_checksumFlag]: 1 } };
  await writeFile(path, compressed ? Buffer.concat([zstdCompressSync(header, options), zstdCompressSync(body, options)]) : header + body);
  return path;
}
function storage() {
  return new SdkSessionStorage(join(root, 'pi-sdk'), workspace, new CanvasImageStore(join(root, 'pi-sdk', 'images'), [join(root, 'dsh_attachments', 'attachments', 'v1')]));
}
const visible = (manager: SessionManager) => foldHistory(importedEvents(manager.getEntries(), piHistoryEvents));

describe('former application transcript import', () => {
  it.each([0, 1, 2, 3])('imports generation %i, preserves source bytes and reopens without importing twice', async version => {
    const path = await source('conversation', version, [user(), assistant()], version > 0);
    const original = await readFile(path);
    const store = storage(), one = store.get('conversation'); expect(store.get('conversation')).toBe(one);
    const manager = await one;
    expect(visible(manager)).toEqual([{ type: 'user', text: '历史问题' }, { type: 'assistant', text: '历史回答' }]);
    expect(manager.buildSessionContext().messages).toHaveLength(2);
    expect(await readFile(path)).toEqual(original);
    const reopened = await storage().get('conversation');
    expect(reopened.getEntries().filter(entry => entry.type === 'custom' && entry.customType === 'legacy-transcript')).toHaveLength(1);
    expect(visible(reopened)).toHaveLength(2);
  });
  it('preserves explicit creation envelopes, streaming text, tool calls and verified image bytes', async () => {
    const envelope = '[todo-list:create-task:v1] {"intent":"create-task","localDate":"2025-01-02","text":"安排旧任务"}';
    const pixels = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64'), hash = createHash('sha256').update(pixels).digest('hex');
    const objectDir = join(root, 'dsh_attachments', 'attachments', 'v1', 'objects', hash.slice(0, 2)); await mkdir(objectDir, { recursive: true }); await writeFile(join(objectDir, hash), pixels);
    const ref = { attachmentId: `sha256:${hash}`, bytes: pixels.length, mediaType: 'image/png', width: 1, height: 1 };
    await source('images', 0, [user(envelope), event('assistant/chunk', { chunk: { type: 'text-delta', text: '已核实' } }, 1),
      event('tool/call', { callId: 'real-call', name: 'read_image', arguments: '{"file_path":"old.png"}' }, 2),
      event('tool/result', { message: { source: { callId: 'real-call' }, content: [{ isError: false, content: [{ type: 'text', text: 'image output' }, { type: 'image', attachment: ref }] }] } }, 3), event('step/end', {}, 4)]);
    const manager = await storage().get('images');
    const messages = manager.buildSessionContext().messages;
    expect(JSON.stringify(messages)).toContain(envelope.replace(/"/g, '\\"'));
    const image = messages.find(message => message.role === 'toolResult');
    expect(image && 'content' in image ? image.content : []).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'image', data: pixels.toString('base64') })]));
    const history = visible(manager);
    expect(history[0]).toMatchObject({ type: 'user', text: '安排旧任务', intent: 'create-task' });
    expect(history).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'assistant', text: '已核实' }), expect.objectContaining({ type: 'tool', callId: 'real-call', argsKnown: true, state: 'done' })]));
  });
  it('retains orphaned and incomplete tool records without inventing successful results', async () => {
    await source('partial', 3, [user(), event('tool/call', { callId: 'pending', name: 'write', arguments: '{}' }, 1)]);
    const manager = await storage().get('partial');
    expect(visible(manager)).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'tool', callId: 'pending', state: 'missing-result' })]));
    expect(manager.buildSessionContext().messages.some(message => message.role === 'toolResult')).toBe(false);
  });
  it.each([0, 1])('expands packed text and reasoning runs from generation %i', async version => {
    await source('packed', version, [user(),
      { type: 'reasoning-chunks', seq0: 1, time0: 101, data: { turn: 't', step: 0, index: 0, dt: [1], texts: ['先', '核实'] } },
      { type: 'text-chunks', seq0: 3, time0: 103, data: { turn: 't', step: 0, index: 1, dt: [1], texts: ['保留', '内容'] } },
      event('step/end', {}, 5)], true);
    expect(visible(await storage().get('packed'))).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'assistant', text: '保留内容', reasoning: '先核实' })]));
  });
  it('atomically merges existing native history and retains an exact backup', async () => {
    const store = storage(), original = await store.get('merged');
    original.appendMessage({ role: 'user', content: '新的提问', timestamp: 200 });
    original.appendMessage({ role: 'assistant', content: [{ type: 'text', text: '新的回答' }], api: 'openai-completions', provider: 'todo-list', model: 'test', stopReason: 'stop', timestamp: 201,
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
    original.appendCustomEntry('preserve-this', { value: true });
    const originalBytes = await readFile(original.getSessionFile()!);
    await source('merged', 3, [user(), assistant()], true);
    const imported = await storage().get('merged');
    expect(visible(imported).filter(turn => turn.type === 'user').map(turn => turn.text)).toEqual(['历史问题', '新的提问']);
    expect(imported.getEntries()).toEqual(expect.arrayContaining([expect.objectContaining({ customType: 'preserve-this', data: { value: true } })]));
    expect(await readFile(`${original.getSessionFile()}.before-legacy-import.bak`)).toEqual(originalBytes);
    expect(imported.buildSessionContext().messages).toHaveLength(4);
  });
  it('rejects corruption and future formats, leaves source intact and allows retry after repair', async () => {
    const path = await source('broken', 0, [user(), assistant()]); await writeFile(path, '{broken');
    const store = storage(); await expect(store.get('broken')).rejects.toThrow('原日志已保留');
    expect((await readdir(store.directory('broken'))).filter(file => file.endsWith('.jsonl'))).toEqual([]);
    await source('broken', 0, [user(), assistant()]); expect(visible(await store.get('broken'))).toHaveLength(2);
    await source('future', 99, [user()]); await expect(store.get('future')).rejects.toThrow('更新的日志格式');
    expect((await readdir(store.directory('future'))).filter(file => file.endsWith('.jsonl'))).toEqual([]);
  });
  it('preserves a user-only history across reopen and deletes only the requested conversation', async () => {
    const own = await source('own', 0, [user()]); const other = await source('other', 0, [user(), assistant()]);
    const store = storage(); const manager = await store.get('own');
    expect(SessionManager.open(manager.getSessionFile()!).buildSessionContext().messages).toHaveLength(1);
    await store.remove('own'); await expect(readFile(own)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(other, 'utf8')).toContain('历史回答');
    expect(await new LegacyTranscriptStore(join(root, 'dsh-sessions')).load('../own')).toBeUndefined();
  });
  it('restores orphan sidebar rows with their actual ids and never replays task creation', async () => {
    await source('known', 3, [user(), assistant()], true);
    await source('orphan', 3, [user('[todo-list:create-task:v1] {"intent":"create-task","localDate":"2025-01-02","text":"旧的请求"}'), assistant()], true);
    const broken = await source('broken', 0, [user()]); await writeFile(broken, 'broken');
    const handle = openDb(join(root, 'db.sqlite'));
    try {
      const repo = new ConversationRepo(handle.db);
      repo.restoreFromHistory({ id: 'known', title: '自己命名', createdAt: 200 });
      const failed = vi.fn();
      expect(await restoreHistoricalConversations(storage().legacy, repo, failed)).toBe(1);
      expect(repo.get('orphan')).toMatchObject({ id: 'orphan', title: '旧的请求', createdAt: 100 });
      expect(repo.get('known')).toMatchObject({ title: '自己命名', createdAt: 200 });
      expect(repo.get('broken')).toBeUndefined(); expect(failed).toHaveBeenCalledOnce();
      // v37 起任务住在文件里 —— 数据库里连 `todos` 表都没有了，
      // 「导入历史会话绝不重放建任务」这条保证由文件层兜着。
      expect(
        handle.db
          .prepare<[], { name: string }>(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'todos'",
          )
          .all(),
      ).toEqual([]);
      expect(await restoreHistoricalConversations(storage().legacy, repo, failed)).toBe(0);
    } finally { handle.close(); }
  });
  it('waits for a concurrent import before deletion and prevents an orphaned native log', async () => {
    const path = await source('delete-race', 3, [user(), assistant()], true);
    const store = storage(), transcript = await store.legacy.load('delete-race');
    let release!: () => void;
    const barrier = new Promise<void>(resolve => { release = resolve; });
    const load = vi.spyOn(store.legacy, 'load').mockImplementation(async () => { await barrier; return transcript; });
    const opening = store.get('delete-race');
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
    let removed = false;
    const removal = store.remove('delete-race').then(() => { removed = true; });
    await Promise.resolve(); expect(removed).toBe(false);
    await expect(store.get('delete-race')).rejects.toThrow('正在删除');
    release(); await opening; await removal;
    await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readdir(store.directory('delete-race'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
