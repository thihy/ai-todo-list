import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TagCatalogEntry } from '@ai-todo/contracts';
import {
  FileProgressLog,
  TagService,
  TaskDirectoryStore,
  TaskMetaStore,
  TaskWorkService,
  TodoRepo,
} from '../../src/index.js';

class MemoryTagSettings {
  entries: TagCatalogEntry[] = [];

  getTagCatalog(): TagCatalogEntry[] {
    return this.entries.map((entry) => ({ ...entry }));
  }

  setTagCatalog(entries: TagCatalogEntry[]): void {
    this.entries = entries.map((entry) => ({ ...entry }));
  }
}

describe('task package storage', () => {
  let root: string;
  let todosDir: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'todo-tasks-package-'));
    todosDir = join(root, 'todos');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('resolves the same task association repeatedly and after reopening', () => {
    const store = new TaskMetaStore(todosDir);
    const repo = new TodoRepo(undefined, { store });
    const directories = new TaskDirectoryStore(todosDir, store);
    const todo = repo.create({ title: '稳定关联' });

    const first = directories.resolve(todo.id);
    expect(directories.resolve(todo.id)).toBe(first);
    expect(basename(first)).toBe(`${todo.id.slice(0, 6)}-稳定关联`);
    expect(existsSync(join(first, 'todo.json'))).toBe(true);

    const reopenedStore = new TaskMetaStore(todosDir);
    const reopenedDirectories = new TaskDirectoryStore(todosDir, reopenedStore);
    expect(reopenedDirectories.resolve(todo.id)).toBe(first);
  });

  it('adopts an external file with one stable document id', () => {
    const store = new TaskMetaStore(todosDir);
    const repo = new TodoRepo(undefined, { store });
    const directories = new TaskDirectoryStore(todosDir, store);
    const todo = repo.create({ title: '外部文件' });
    const taskDir = directories.resolve(todo.id);
    writeFileSync(join(taskDir, 'outside.md'), '# externally created', 'utf8');

    const first = store.refresh(todo.id, [
      { fileName: 'outside.md', kind: 'note_md' },
    ]);
    const adoptedId = first.documents[0]!.id;
    const second = store.refresh(todo.id, [
      { fileName: 'outside.md', kind: 'note_md' },
    ]);

    expect(second.documents).toEqual([
      { id: adoptedId, fileName: 'outside.md', kind: 'note_md' },
    ]);
    expect(new TaskMetaStore(todosDir).read(todo.id).documents[0]!.id).toBe(adoptedId);
  });

  it('renames a task directory on success and keeps the old association on collision', () => {
    const store = new TaskMetaStore(todosDir);
    const repo = new TodoRepo(undefined, { store });
    const directories = new TaskDirectoryStore(todosDir, store);
    const todo = repo.create({ title: 'Old' });
    const oldDir = directories.resolve(todo.id);
    writeFileSync(join(oldDir, 'progress.md'), 'saved', 'utf8');

    const moved = directories.rename(todo.id, 'New');
    expect(moved.dirRenamed).toBe(true);
    expect(directories.resolve(todo.id)).toBe(moved.newDir);
    expect(existsSync(join(moved.newDir, 'progress.md'))).toBe(true);

    mkdirSync(join(todosDir, `${todo.id.slice(0, 6)}-Blocked`));
    const failed = directories.rename(todo.id, 'Blocked');
    expect(failed.dirRenamed).toBe(false);
    expect(directories.resolve(todo.id)).toBe(moved.newDir);
  });

  it('merges progress bursts with the same note within the five-minute window', () => {
    const now = 1_700_000_000_000;
    const store = new TaskMetaStore(todosDir);
    const repo = new TodoRepo(undefined, { store });
    const todo = repo.create({ title: '进展合并' });
    let nextId = 0;
    const log = new FileProgressLog(store, () => `entry-${++nextId}`);

    const first = log.record(todo.id, 20, '同一件事', now);
    const merged = log.record(todo.id, 60, '同一件事', now + 1_000);
    const separate = log.record(todo.id, 70, '同一件事', now + 6 * 60_000);

    expect(merged.id).toBe(first.id);
    expect(log.list(todo.id)).toHaveLength(2);
    expect(log.list(todo.id)[0]!.id).toBe(separate.id);
  });

  it('renames and merges tag associations while preserving historical tasks', () => {
    const store = new TaskMetaStore(todosDir);
    const repo = new TodoRepo(undefined, { store });
    const settings = new MemoryTagSettings();
    const tags = new TagService(settings, store);
    const active = repo.create({ title: '有效', tags: ['工作', '旧'] });
    const historical = repo.create({ title: '历史', tags: ['工作', '旧'] });
    repo.delete(historical.id);
    settings.setTagCatalog([
      { name: '工作', color: '#112233', retiredAt: null },
      { name: '旧', color: '#334455', retiredAt: null },
    ]);

    tags.rename('工作', '项目');
    expect(store.read(active.id).tags).toEqual(['项目', '旧']);
    expect(store.read(historical.id).tags).toEqual(['工作', '旧']);

    const merged = tags.merge(['旧'], '项目');
    expect(merged.affectedTodoIds).toEqual([active.id]);
    expect(store.read(active.id).tags).toEqual(['项目']);
    expect(settings.entries.find((entry) => entry.name === '旧')!.retiredAt).not.toBeNull();
  });

  it('persists a running work session across store recreation', () => {
    const store = new TaskMetaStore(todosDir);
    const repo = new TodoRepo(undefined, { store });
    const todo = repo.create({ title: '处理中' });
    let now = 1_700_000_000_000;
    const changed = (): void => undefined;

    new TaskWorkService(store, changed, () => now).command(todo.id, 'start');
    const reopenedStore = new TaskMetaStore(todosDir);
    const reopened = new TaskWorkService(reopenedStore, changed, () => now + 25_000);

    expect(reopened.running()?.id).toBe(todo.id);
    expect(reopenedStore.read(todo.id).workSession).toEqual({
      startedAt: now,
      elapsedMs: 0,
    });
  });
});
