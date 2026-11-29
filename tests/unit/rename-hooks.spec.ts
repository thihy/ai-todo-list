// Rename-hook tests — best-effort task-dir rename on todo.update.
//
// Locks the contract that renaming a task:
//   1. Updates the task's title (handled by TaskRepo.update → todo.json).
//   2. Best-effort moves the per-task directory to the new slug.
//   3. Always rewrites the attachment file paths that lived under the old
//      dir so they don't dangle after a rename.
//   4. Never throws — a failed rename is logged + swallowed.
//
// v37 起关联住在 todo.json 里 —— 目录改名不会让关联失效。

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TodoRepo } from '../../packages/desktop/app/main/files/todo-repo';
import { renameTaskDir, writeTodoJson } from '../../packages/desktop/app/main/files/rename-hooks';
import * as paths from '../../packages/desktop/app/main/files/paths';
import { TaskDirectoryStore } from '../../packages/desktop/app/main/files/task-directories';
import { TaskMetaStore } from '../../packages/desktop/app/main/files/task-meta';

describe('renameTaskDir', () => {
  let dir: string;
  let repo: TodoRepo;
  let todosDir: string;
  let taskMeta: TaskMetaStore;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'todo-list-rename-'));
    todosDir = join(dir, 'todos');
    taskMeta = new TaskMetaStore(todosDir);
    repo = new TodoRepo(undefined, { store: taskMeta });
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('moves the per-task directory when the slug changes', () => {
    const t = repo.create({ title: 'Old' });
    const oldDir = paths.todoDir(todosDir, 'Old', t.id);
    writeFileSync(join(oldDir, 'progress.md'), '<p>x</p>', 'utf8');
    expect(existsSync(oldDir)).toBe(true);

    const result = renameTaskDir({
      todosDir,
      todoId: t.id,
      oldTitle: 'Old',
      newTitle: 'New',
      taskMeta,
    });

    expect(result.dirRenamed).toBe(true);
    expect(result.pathsUpdated).toBe(0);
    // The task id prefix keeps same-title directories collision-free.
    const expectedNewDir = join(todosDir, `${t.id.slice(0, 6)}-New`);
    expect(existsSync(expectedNewDir)).toBe(true);
    expect(existsSync(join(expectedNewDir, 'progress.md'))).toBe(true);

    expect(existsSync(oldDir)).toBe(false);
    // 关联跟着文件走 —— 改名之后仍然解析得到同一个任务。
    expect(taskMeta.dirOf(t.id)).toBe(expectedNewDir);
  });

  it('rewrites the attachment file paths to the new dir', () => {
    const t = repo.create({ title: 'A' });
    const oldDir = paths.todoDir(todosDir, 'A', t.id);
    mkdirSync(join(oldDir, 'attachments'), { recursive: true });
    const attPath = join(oldDir, 'attachments', '01abc-note.txt');
    writeFileSync(attPath, 'data', 'utf8');
    // v36 起附件记录住在任务目录的 todo.json 里（以前是 inbox_attachments 表）。
    taskMeta.update(t.id, (meta) => {
      meta.attachments.push({
        id: '01abc',
        todoId: t.id,
        filePath: attPath,
        mime: 'text/plain',
        createdAt: Date.now(),
      });
    });

    const result = renameTaskDir({
      todosDir,
      todoId: t.id,
      oldTitle: 'A',
      newTitle: 'B',
      taskMeta,
    });

    expect(result.dirRenamed).toBe(true);
    expect(result.pathsUpdated).toBe(1);
    const expectedNewDir = join(todosDir, `${t.id.slice(0, 6)}-B`);
    const record = taskMeta.read(t.id).attachments[0]!;
    expect(record.filePath).toBe(join(expectedNewDir, 'attachments', '01abc-note.txt'));
  });

  it('is a no-op when the slug does not change', () => {
    const t = repo.create({ title: 'Same' });
    const taskDir = paths.todoDir(todosDir, 'Same', t.id);
    writeFileSync(join(taskDir, 'progress.md'), '<p>x</p>', 'utf8');
    const result = renameTaskDir({
      todosDir,
      todoId: t.id,
      oldTitle: 'Same',
      newTitle: 'Same',
      taskMeta,
    });
    expect(result.dirRenamed).toBe(false);
    expect(result.pathsUpdated).toBe(0);
    expect(existsSync(join(taskDir, 'progress.md'))).toBe(true);
  });

  it('never throws on a missing old dir', () => {
    const t = repo.create({ title: 'Ghost' });
    // The old dir was never created (e.g. the task had no on-disk files yet).
    expect(() =>
      renameTaskDir({
        todosDir,
        todoId: t.id,
        oldTitle: 'Ghost',
        newTitle: 'Spirit',
        taskMeta,
      }),
    ).not.toThrow();
  });
});

describe('writeTodoJson', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'todo-list-todojson-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('writes a JSON snapshot to {taskDir}/todo.json', () => {
    const taskDir = join(dir, 'T');
    writeTodoJson(taskDir, {
      id: '01ABC',
      title: 'T',
      status: 'next',
      priority: 'low',
      tags: [],
      dueAt: null,
      createdAt: 1,
      updatedAt: 2,
      doneAt: null,
      plannedFor: null,
    });
    const path = paths.todoJsonPath(taskDir);
    expect(existsSync(path)).toBe(true);
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    expect(parsed.id).toBe('01ABC');
    expect(parsed.title).toBe('T');
  });
});
