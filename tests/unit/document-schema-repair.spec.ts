import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, LATEST_SCHEMA_VERSION } from '../../src/main/db/schema';
import { DocumentStore } from '../../src/main/files/documents';
import { TaskMetaStore } from '../../src/main/files/task-meta';
import { seedLegacyDb } from './helpers/legacy-db';
import {
  readLegacyTaskArchive,
  importLegacyTaskRows,
} from '../../src/main/db/task-rows-migration';

describe('document schema repair', () => {
  it('v24 preserves local edits, exports missing notes and drawings, and drops both tables', () => {
    const dir = mkdtempSync(join(tmpdir(), 'todo-files-migrate-'));
    const todosDir = join(dir, 'todos');
    const path = join(dir, 'todos.db');
    const taskId = '01ABCDEFGHJKMNPQRSTVWXYZEE';

    // 一张 v23 的老库：任务在数据库里，文档状态也在数据库里。
    const legacy = seedLegacyDb(path, 23, {
      todo: { id: taskId, title: '旧任务', storageDir: 'stable-dir' },
    });
    legacy
      .prepare('INSERT INTO document_versions(todo_id, file_name, content, saved_at) VALUES (?, ?, ?, 1)')
      .run(taskId, 'progress.md', '旧数据库正文');
    legacy
      .prepare('INSERT INTO document_versions(todo_id, file_name, content, saved_at) VALUES (?, ?, ?, 1)')
      .run(taskId, '恢复.md', '仅数据库有');
    legacy
      .prepare('INSERT INTO drawings(id, todo_id, title, path, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)')
      .run('old-id', taskId, '架构', '架构.excalidraw');
    legacy.close();

    // 磁盘上已经有本地内容 —— 文件永远赢过数据库。
    const taskDir = join(todosDir, 'stable-dir');
    mkdirSync(taskDir, { recursive: true });
    writeFileSync(join(taskDir, 'progress.md'), '本地最新');
    writeFileSync(join(taskDir, '架构.excalidraw'), '{"elements":[]}');

    try {
      let handle = openDb(path);
      expect(readFileSync(join(taskDir, 'progress.md'), 'utf8')).toBe('本地最新');
      expect(readFileSync(join(taskDir, '恢复.md'), 'utf8')).toBe('仅数据库有');
      expect(readFileSync(join(taskDir, '架构.excalidraw'), 'utf8')).toBe('{"elements":[]}');
      expect(
        handle.db.prepare("SELECT name FROM sqlite_master WHERE name IN ('document_versions', 'drawings')").all(),
      ).toEqual([]);
      const archive = JSON.parse(
        readFileSync(join(dir, 'migration-backups', 'file-documents-v24.json'), 'utf8'),
      );
      expect(archive.versions).toHaveLength(2);

      // v37 起任务本体也住进文件里 —— 而且**沿用**原来的目录名。
      const store = new TaskMetaStore(todosDir);
      expect(importLegacyTaskRows(store, readLegacyTaskArchive(dir))).toBe(1);
      expect(store.dirOf(taskId)).toBe(taskDir);

      handle.close();
      handle = openDb(path);
      expect(readFileSync(join(taskDir, 'progress.md'), 'utf8')).toBe('本地最新');
      handle.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('修复已标记 v20 的旧文档结构，保留历史和链接，并恢复默认进展及新增文档', () => {
    const dir = mkdtempSync(join(tmpdir(), 'todo-document-repair-'));
    const path = join(dir, 'db.sqlite');
    const taskId = '01ABCDEFGHJKMNPQRSTVWXYZFF';

    // v20 的库：文档索引表（task_documents）还在，版本按 document_id 寻址。
    const legacy = seedLegacyDb(path, 20, {
      todo: { id: taskId, title: '旧任务' },
    });
    const insert = legacy.prepare('INSERT INTO task_documents VALUES (?, ?, ?, ?, ?, ?, 1, 1)');
    insert.run('progress-id', taskId, 'progress', '进展', null, null);
    insert.run('note-id', taskId, 'note_md', '原笔记', null, null);
    insert.run('link-id', taskId, 'link', '资料', 'https://example.com', '说明');
    const version = legacy.prepare('INSERT INTO document_versions(document_id, content, saved_at) VALUES (?, ?, ?)');
    version.run('progress-id', '第一版', 1);
    version.run('progress-id', '第二版', 2);
    version.run('note-id', '保留笔记内容', 3);
    legacy.close();

    try {
      let handle = openDb(path);
      expect(handle.db.prepare('SELECT MAX(version) AS version FROM schema_meta').get()).toEqual({
        version: LATEST_SCHEMA_VERSION,
      });
      expect(
        handle.db.prepare("SELECT name FROM sqlite_master WHERE name IN ('document_versions', 'drawings')").all(),
      ).toEqual([]);
      const migratedDir = join(dir, 'todos', `${taskId.slice(0, 6)}-旧任务`);
      expect(readFileSync(join(migratedDir, 'progress.md'), 'utf8')).toBe('第二版');
      expect(readFileSync(join(migratedDir, '原笔记.md'), 'utf8')).toBe('保留笔记内容');
      expect(existsSync(join(dir, 'migration-backups', 'file-documents-v24.json'))).toBe(true);

      // v36 起链接住在任务目录的 todo.json 里 —— 迁移期先导出成归档，
      // bootstrap 再并进 todo.json。表本身已经退休。
      const children = JSON.parse(
        readFileSync(join(dir, 'migration-backups', 'task-children-v36.json'), 'utf8'),
      );
      expect(
        children.tasks[taskId].links.map((link: { id: string; url: string }) => ({
          id: link.id,
          url: link.url,
        })),
      ).toEqual([{ id: 'link-id', url: 'https://example.com' }]);
      expect(handle.db.prepare("SELECT name FROM sqlite_master WHERE name = 'todo_links'").all()).toEqual([]);

      // v37 起任务本体也住进 todo.json —— 目录沿用 v24 定下的那个。
      const store = new TaskMetaStore(join(dir, 'todos'));
      expect(importLegacyTaskRows(store, readLegacyTaskArchive(dir))).toBe(1);
      expect(store.dirOf(taskId)).toBe(migratedDir);

      const docs = new DocumentStore();
      docs.ensureDefaultDocs(taskId, migratedDir);
      const note = docs.createNoteFile(migratedDir, '文档');
      expect(docs.listFiles(migratedDir).map((file) => file.fileName)).toEqual([
        'progress.md',
        note.fileName,
        '原笔记.md',
      ]);
      docs.saveContent(migratedDir, taskId, note.fileName, '新文档正文');
      expect(docs.read(taskId, note.fileName, migratedDir).content).toBe('新文档正文');

      handle.close();
      handle = openDb(path);
      expect(
        handle.db.prepare("SELECT name FROM sqlite_master WHERE name IN ('document_versions', 'drawings')").all(),
      ).toEqual([]);
      handle.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
