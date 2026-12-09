// ConversationStore —— 文件化的对话存储（1.1.0）。
//
// 行为契约（与旧的 SQLite ConversationRepo 一致）：
//   - list() 不带参 → 默认 10 条；超过 50 条夹紧
//   - list({ offset }) → 翻页；负数/NaN 夹到 0
//   - list({ includeArchived }) → 含归档
//   - count() 与 list() 的过滤条件一致
//   - 删除 = 删掉整个对话目录（连记录一起）
//   - sweep 只清未归档、且不绑定任务的对话，按 updatedAt 升序
//   - 一个任务最多一个对话（旧的 todo_id 唯一索引语义）
//   - 索引由扫描目录重建；坏文件跳过，不阻断启动

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ConversationStore,
  DEFAULT_CONVERSATION_LIST_LIMIT,
  MAX_CONVERSATION_LIST_LIMIT,
  conversationDir,
} from '../../packages/desktop/app/main/files/conversation-store';

describe('ConversationStore', () => {
  let dir: string;
  let workspace: string;
  let store: ConversationStore;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'todo-list-conv-store-'));
    workspace = join(dir, 'ai-workspace');
    store = new ConversationStore(workspace);
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /** 造一条指定 id / 时间戳的对话（restoreFromHistory 会写身份与时间）。 */
  const seed = (id: string, updatedAt: number, archived = false): void => {
    store.restoreFromHistory({ id, title: id, createdAt: updatedAt });
    if (archived) store.applyImportedState(id, { archived: true });
  };

  it('creates a conversation that survives a reopen', () => {
    const conv = store.create({ title: '新对话' });
    expect(conv.archived).toBe(false);
    expect(conv.permissionPreset).toBeNull();
    const reopened = new ConversationStore(workspace);
    expect(reopened.get(conv.id)?.title).toBe('新对话');
    const meta = JSON.parse(
      readFileSync(join(conversationDir(workspace, conv.id), 'conversation.json'), 'utf8'),
    ) as { id: string; title: string };
    expect(meta.id).toBe(conv.id);
    expect(meta.title).toBe('新对话');
  });

  it('persists automation ownership independently of titles', () => {
    const first = store.create({ title: '同名任务', automationId: 'automation-a' });
    const second = store.create({ title: '同名任务', automationId: 'automation-b' });
    const legacy = store.create({ title: '原有对话' });
    store.associateAutomation(legacy.id, 'automation-a');
    store.associateAutomation(first.id, 'automation-b');
    expect(store.get(first.id)?.automationId).toBe('automation-a');
    expect(store.get(second.id)?.automationId).toBe('automation-b');
    expect(store.list().find(row => row.id === legacy.id)?.automationId).toBe('automation-a');
    expect(new ConversationStore(workspace).get(legacy.id)?.automationId).toBe('automation-a');
  });

  it('returns the default page size when no limit is given', () => {
    for (let i = 0; i < 25; i++) seed(`c-${i}`, 1000 + i);
    expect(store.list()).toHaveLength(DEFAULT_CONVERSATION_LIST_LIMIT);
    expect(DEFAULT_CONVERSATION_LIST_LIMIT).toBe(10);
  });

  it('honours an explicit limit and clamps an oversized one', () => {
    for (let i = 0; i < 80; i++) seed(`c-${i}`, 1000 + i);
    expect(store.list({ limit: 5 })).toHaveLength(5);
    expect(store.list({ limit: 999 })).toHaveLength(MAX_CONVERSATION_LIST_LIMIT);
    expect(MAX_CONVERSATION_LIST_LIMIT).toBe(50);
    expect(store.list({ limit: 0 })).toHaveLength(DEFAULT_CONVERSATION_LIST_LIMIT);
    expect(store.list({ limit: -5 })).toHaveLength(DEFAULT_CONVERSATION_LIST_LIMIT);
    expect(store.list({ limit: NaN })).toHaveLength(DEFAULT_CONVERSATION_LIST_LIMIT);
  });

  it('walks forward by offset', () => {
    for (let i = 0; i < 25; i++) seed(`c-${i}`, 1000 + i);
    const page1 = store.list({ limit: 10, offset: 0 });
    const page2 = store.list({ limit: 10, offset: 10 });
    expect(page1).toHaveLength(10);
    expect(page2).toHaveLength(10);
    const ids1 = new Set(page1.map(c => c.id));
    expect(ids1.size).toBe(10);
    for (const c of page2) expect(ids1.has(c.id)).toBe(false);
    expect(page1[0]!.updatedAt).toBeGreaterThan(page2[page2.length - 1]!.updatedAt);
  });

  it('clamps a negative or fractional offset to 0', () => {
    seed('only', 1000);
    expect(store.list({ offset: -1 })).toHaveLength(1);
    expect(store.list({ offset: NaN })).toHaveLength(1);
  });

  it('counts with the same filter as list()', () => {
    for (let i = 0; i < 12; i++) seed(`c-${i}`, 1000 + i);
    for (let i = 0; i < 4; i++) seed(`a-${i}`, 2000 + i, true);
    expect(store.count()).toBe(12);
    expect(store.count(true)).toBe(16);
    expect(store.list()).toHaveLength(10);
    expect(store.list({ limit: 100 })).toHaveLength(12);
  });

  it('hides archived conversations from the default list', () => {
    seed('live', 1000);
    seed('dead', 1001, true);
    expect(store.list().map(c => c.id)).toEqual(['live']);
    expect(store.list({ includeArchived: true }).map(c => c.id).sort()).toEqual(['dead', 'live']);
  });

  it('deletes the whole conversation directory', () => {
    const conv = store.create({ title: '带记录' });
    mkdirSync(join(conversationDir(workspace, conv.id), 'sessions'), { recursive: true });
    writeFileSync(join(conversationDir(workspace, conv.id), 'sessions', 's.jsonl'), '{}\n');
    expect(store.delete(conv.id)).toBe(true);
    expect(store.get(conv.id)).toBeUndefined();
    expect(store.hasDir(conv.id)).toBe(false);
  });

  it('deleteMany returns the number of conversations actually removed', () => {
    seed('a', 1);
    seed('b', 2);
    expect(store.deleteMany([])).toBe(0);
    expect(store.deleteMany(['a', 'ghost', 'b'])).toBe(2);
    expect(store.count(true)).toBe(0);
  });

  it('sweep removes the oldest unarchived conversations over the cap', () => {
    for (let i = 0; i < 15; i++) seed(`c-${i}`, 100 + i);
    expect(store.sweep(10)).toEqual(['c-0', 'c-1', 'c-2', 'c-3', 'c-4']);
    expect(store.count(true)).toBe(10);
  });

  it('sweep never touches archived or task-bound conversations', () => {
    for (let i = 0; i < 8; i++) seed(`live-${i}`, 1100 + i);
    for (let i = 0; i < 4; i++) seed(`arch-${i}`, 1000 + i, true);
    const bound = store.forTodo('todo-1');
    expect(store.sweep(5)).toEqual(['live-0', 'live-1', 'live-2']);
    const all = store.list({ includeArchived: true }).map(c => c.id);
    for (const id of ['arch-0', 'arch-1', 'arch-2', 'arch-3', bound.id]) {
      expect(all).toContain(id);
    }
  });

  it('sweep is a no-op when the cap is not exceeded or unlimited', () => {
    seed('a', 1);
    expect(store.sweep(0)).toEqual([]);
    expect(store.sweep(-5)).toEqual([]);
    expect(store.sweep(10)).toEqual([]);
    expect(store.count(true)).toBe(1);
  });

  it('keeps at most one conversation per task', () => {
    const first = store.forTodo('todo-1');
    const second = store.forTodo('todo-1');
    expect(second.id).toBe(first.id);
    expect(store.count(true)).toBe(1);
    // 归档后再次请求 → 复活同一条
    store.archive(first.id);
    expect(store.forTodo('todo-1').id).toBe(first.id);
    expect(store.get(first.id)?.archived).toBe(false);
  });

  it('binds one stable conversation to each task document', () => {
    const taskChat = store.forTodo('todo-1');
    const first = store.forDocument('todo-1', '方案.md', 'note_md');
    const second = store.forDocument('todo-1', '方案.md', 'note_md');
    const other = store.forDocument('todo-1', '预算.xlsx', 'xlsx');

    expect(second.id).toBe(first.id);
    expect(other.id).not.toBe(first.id);
    expect(first.todoId).toBe('todo-1');
    expect(first.documentFileName).toBe('方案.md');
    expect(first.documentKind).toBe('note_md');
    expect(store.forTodo('todo-1').id).toBe(taskChat.id);
    expect(store.sweep(1)).toEqual([]);
  });

  it('stores the permission preset without touching updatedAt', () => {
    const conv = store.create({ title: 'A' });
    const before = store.get(conv.id)!.updatedAt;
    expect(store.setPermissionPreset(conv.id, 'read-only')).toBe(true);
    expect(store.get(conv.id)?.permissionPreset).toBe('read-only');
    expect(store.get(conv.id)!.updatedAt).toBe(before);
    expect(store.setPermissionPreset(conv.id, null)).toBe(true);
    expect(store.get(conv.id)?.permissionPreset).toBeNull();
    expect(store.setPermissionPreset('no-such-id', 'auto')).toBe(false);
  });

  it('rename rejects an empty title and refuses archived conversations', () => {
    const conv = store.create({ title: 'A' });
    expect(() => store.rename(conv.id, '   ')).toThrow();
    expect(store.rename(conv.id, '新名字')).toBe(true);
    expect(store.get(conv.id)?.title).toBe('新名字');
    store.archive(conv.id);
    expect(store.rename(conv.id, '再改')).toBe(false);
  });

  it('restores a historical identity only once', () => {
    expect(store.restoreFromHistory({ id: 'legacy', title: '历史对话', createdAt: 200 })).toBe(true);
    expect(store.restoreFromHistory({ id: 'legacy', title: '再来一次', createdAt: 300 })).toBe(false);
    expect(store.get('legacy')?.title).toBe('历史对话');
    expect(store.get('legacy')?.createdAt).toBe(200);
  });

  it('skips broken metadata files when rebuilding the index', () => {
    const good = store.create({ title: '好的' });
    const brokenDir = join(workspace, 'conversations', 'broken');
    mkdirSync(brokenDir, { recursive: true });
    writeFileSync(join(brokenDir, 'conversation.json'), '{ 不是 JSON');
    const reopened = new ConversationStore(workspace);
    expect(reopened.get(good.id)?.title).toBe('好的');
    expect(reopened.count(true)).toBe(1);
  });
});
