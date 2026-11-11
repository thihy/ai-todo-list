// v36 迁移：任务子数据（链接 / 附件 / 进展时间线）从 SQLite 搬进 todo.json。
//
// 迁移分两段（跨存储边界）：
//   1. 迁移期把三张旧表导出成 `migration-backups/task-children-v36.json`，删表。
//   2. bootstrap 期读归档 → 解析任务目录 → 并进 todo.json → 删归档。
//
// 这里钉住两段的行为：导出内容完整、三张表真的没了、归档能被并进任务目录
// 的 todo.json、以及重复并入不会产生重复条目（幂等）。

import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, LATEST_SCHEMA_VERSION } from '../../src/main/db/schema';
import {
  legacyTaskChildrenArchivePath,
  readLegacyTaskChildrenArchive,
  importLegacyTaskChildren,
} from '../../src/main/db/task-children-migration';
import { TaskDirectoryStore } from '../../src/main/files/task-directories';
import { TaskMetaStore } from '../../src/main/files/task-meta';
import { TodoRepo } from '../../src/main/db/todo-repo';

describe('v36 retires the task child tables', () => {
  it('exports the legacy rows, drops the tables, and moves them into todo.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'todo-children-v36-'));
    try {
      // 一张只到 v35 的老库：三张表在、行在。
      const legacy = new Database(join(dir, 'legacy.db'));
      legacy.exec(`
        CREATE TABLE schema_meta (version INTEGER PRIMARY KEY);
        INSERT INTO schema_meta(version) VALUES (35);
        CREATE TABLE todos (id TEXT PRIMARY KEY, title TEXT NOT NULL, storage_dir TEXT);
        CREATE TABLE todo_links (id TEXT PRIMARY KEY, todo_id TEXT NOT NULL, title TEXT,
          url TEXT NOT NULL, description TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
        CREATE TABLE inbox_attachments (id TEXT PRIMARY KEY, todo_id TEXT NOT NULL,
          file_path TEXT NOT NULL, mime TEXT NOT NULL, created_at INTEGER NOT NULL);
        CREATE TABLE progress_log (id TEXT PRIMARY KEY, todo_id TEXT NOT NULL,
          percent INTEGER NOT NULL, note TEXT, created_at INTEGER NOT NULL);
        INSERT INTO todos VALUES ('todo-1', '旧任务', 'todo-1-old');
        INSERT INTO todo_links VALUES ('link-1', 'todo-1', '资料', 'https://example.com', '说明', 1, 1);
        INSERT INTO inbox_attachments VALUES ('att-1', 'todo-1', 'C:/tmp/a.png', 'image/png', 2);
        INSERT INTO progress_log VALUES ('prog-1', 'todo-1', 40, '做到一半', 3);
      `);
      legacy.close();

      // 迁移期：导出 + 删表。
      const migrated = openDb(join(dir, 'legacy.db'));
      try {
        expect(
          migrated.db
            .prepare<[], { name: string }>(
              "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('todo_links','inbox_attachments','progress_log')",
            )
            .all(),
        ).toEqual([]);
        expect(migrated.db.prepare('SELECT MAX(version) AS version FROM schema_meta').get()).toEqual({
          version: LATEST_SCHEMA_VERSION,
        });
      } finally {
        migrated.close();
      }

      // 归档存在且内容完整。
      expect(existsSync(legacyTaskChildrenArchivePath(dir))).toBe(true);
      const tasks = readLegacyTaskChildrenArchive(dir);
      expect(Object.keys(tasks)).toEqual(['todo-1']);
      expect(tasks['todo-1']!.links).toHaveLength(1);
      expect(tasks['todo-1']!.links[0]).toMatchObject({ id: 'link-1', url: 'https://example.com' });
      expect(tasks['todo-1']!.attachments[0]).toMatchObject({ id: 'att-1', mime: 'image/png' });
      expect(tasks['todo-1']!.progressLog[0]).toMatchObject({ id: 'prog-1', percent: 40, note: '做到一半' });

      // bootstrap 期：并进任务的 todo.json。
      const todosDir = join(dir, 'todos');
      const handle = openDb(join(dir, 'legacy.db'));
      try {
        const directories = new TaskDirectoryStore(handle.db, todosDir);
        const taskMeta = new TaskMetaStore(todosDir, (id) => directories.resolve(id));
        expect(importLegacyTaskChildren(taskMeta, tasks)).toBe(3);

        const meta = taskMeta.read('todo-1');
        expect(meta.links.map((link) => link.id)).toEqual(['link-1']);
        expect(meta.attachments.map((item) => item.id)).toEqual(['att-1']);
        expect(meta.progressLog.map((entry) => entry.id)).toEqual(['prog-1']);

        // 真的落盘了 —— 重开一个 store 还在。
        const reopened = new TaskMetaStore(todosDir, (id) => directories.resolve(id));
        expect(reopened.read('todo-1').links).toHaveLength(1);

        // 幂等：再并一次不会产生重复条目。
        expect(importLegacyTaskChildren(taskMeta, tasks)).toBe(0);
        expect(taskMeta.read('todo-1').links).toHaveLength(1);
      } finally {
        handle.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not create the tables on a fresh database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'todo-children-fresh-'));
    try {
      const handle = openDb(join(dir, 'fresh.db'));
      try {
        expect(
          handle.db
            .prepare<[], { name: string }>(
              "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('todo_links','inbox_attachments','progress_log')",
            )
            .all(),
        ).toEqual([]);
        expect(existsSync(legacyTaskChildrenArchivePath(dir))).toBe(false);
      } finally {
        handle.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps the task snapshot and the child records in the same file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'todo-children-merge-'));
    try {
      const handle = openDb(join(dir, 'todos.db'));
      const todosDir = join(dir, 'todos');
      try {
        const repo = new TodoRepo(handle.db);
        const todo = repo.create({ title: '任务' });
        const directories = new TaskDirectoryStore(handle.db, todosDir);
        const taskMeta = new TaskMetaStore(todosDir, (id) => directories.resolve(id));

        // 快照写入（任务字段）后再写子数据 —— 两者必须都在 todo.json 里。
        taskMeta.writeSnapshot(todo.id, { id: todo.id, title: '任务' });
        taskMeta.update(todo.id, (meta) => {
          meta.links.push({
            id: 'link-1',
            todoId: todo.id,
            title: null,
            url: 'https://example.com',
            description: null,
            createdAt: 1,
            updatedAt: 1,
            appLink: null,
          });
        });
        // 再写一次快照 —— 不能把子数据冲掉。
        taskMeta.writeSnapshot(todo.id, { id: todo.id, title: '改过的标题' });

        const raw = JSON.parse(readFileSync(join(directories.resolve(todo.id), 'todo.json'), 'utf8'));
        expect(raw.title).toBe('改过的标题');
        expect(raw.links).toHaveLength(1);
      } finally {
        handle.close();
        rmSync(dir, { recursive: true, force: true });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
