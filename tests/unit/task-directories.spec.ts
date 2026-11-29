import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { TodoRepo } from '../../packages/desktop/app/main/files/todo-repo';
import { TaskDirectoryStore } from '../../packages/desktop/app/main/files/task-directories';
import { TaskMetaStore } from '../../packages/desktop/app/main/files/task-meta';

describe('TaskDirectoryStore', () => {
  let root: string;
  let todosDir: string;
  let repo: TodoRepo;
  let dirs: TaskDirectoryStore;
  let taskMeta: TaskMetaStore;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'todo-dirs-'));
    todosDir = join(root, 'todos');
    taskMeta = new TaskMetaStore(todosDir);
    repo = new TodoRepo(undefined, { store: taskMeta });
    dirs = new TaskDirectoryStore(todosDir, taskMeta);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('persists a prefixed association and returns it on every resolve', () => {
    const todo = repo.create({ title: '同名任务' });
    const first = dirs.resolve(todo.id);
    const second = dirs.resolve(todo.id);
    expect(first).toBe(second);
    expect(basename(first)).toBe(`${todo.id.slice(0, 6)}-同名任务`);
    // 关联住在 todo.json 里 —— 不是数据库的一列。
    expect(existsSync(join(first, 'todo.json'))).toBe(true);
  });

  it('updates the association only when a directory rename succeeds', () => {
    const todo = repo.create({ title: 'Old' });
    const oldDir = dirs.resolve(todo.id);
    writeFileSync(join(oldDir, 'progress.md'), '<p>saved</p>');
    const moved = dirs.rename(todo.id, 'New');
    expect(moved.dirRenamed).toBe(true);
    expect(dirs.resolve(todo.id)).toBe(moved.newDir);
    expect(existsSync(join(moved.newDir, 'progress.md'))).toBe(true);

    // Occupied target makes the rename fail; association remains on New.
    const blockedTarget = join(todosDir, `${todo.id.slice(0, 6)}-Blocked`);
    mkdirSync(blockedTarget);
    const failed = dirs.rename(todo.id, 'Blocked');
    expect(failed.dirRenamed).toBe(false);
    expect(dirs.resolve(todo.id)).toBe(moved.newDir);
  });

  it('throws for an unknown task instead of inventing a directory', () => {
    expect(() => dirs.resolve('nope')).toThrow(/todo_not_found/);
  });
});
