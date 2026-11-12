// v38 迁移：SQLite conversations 表 → 工作区的 conversation.json。
//
// 契约：
//   - 迁移期把整张表导出成 migration-backups/conversations-v38.json 并删表
//   - bootstrap 期按 id 并入工作区（幂等：已存在就跳过）
//   - 归档消费后删除；导入失败时归档保留，下次启动重试
//   - 旧行的归档标记 / 权限预设 / 自动化关联 / 任务绑定都要带过来

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../../src/main/db/schema';
import {
  exportLegacyConversations,
  importLegacyConversationRows,
  legacyConversationArchivePath,
  readLegacyConversationArchive,
} from '../../src/main/db/conversation-legacy';
import { ConversationStore } from '../../src/main/files/conversation-store';

// 旧库里的 conversations 表（v38 之后新库不再创建它）。
const LEGACY_TABLE = [
  'CREATE TABLE conversations (',
  ' id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at INTEGER NOT NULL,',
  ' updated_at INTEGER NOT NULL, archived INTEGER NOT NULL DEFAULT 0,',
  ' permission_preset TEXT, automation_id TEXT, todo_id TEXT)',
].join(' ');
const FULL_INSERT = 'INSERT INTO conversations(id, title, created_at, updated_at, archived, permission_preset, automation_id, todo_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)';
const SIMPLE_INSERT = 'INSERT INTO conversations(id, title, created_at, updated_at, archived) VALUES (?, ?, ?, ?, ?)';

describe('v38 对话迁移', () => {
  let dir: string;
  let workspace: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'todo-list-conv-migrate-'));
    workspace = join(dir, 'ai-workspace');
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('exports the table into an archive and drops it', () => {
    const path = join(dir, 'db.sqlite');
    const handle = openDb(path);
    handle.db.exec(LEGACY_TABLE);
    handle.db.prepare(FULL_INSERT).run('c-1', '第一条', 100, 200, 1, 'read-only', 'automation-a', 'todo-1');
    expect(existsSync(legacyConversationArchivePath(dir))).toBe(false);

    exportLegacyConversations(handle.db);

    expect(existsSync(legacyConversationArchivePath(dir))).toBe(true);
    const rows = readLegacyConversationArchive(dir);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 'c-1',
      title: '第一条',
      createdAt: 100,
      updatedAt: 200,
      archived: true,
      permissionPreset: 'read-only',
      automationId: 'automation-a',
      todoId: 'todo-1',
    });
    const tables = handle.db
      .prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'conversations'")
      .all();
    expect(tables).toEqual([]);
    handle.close();
  });

  it('imports the archive into the workspace and is idempotent', () => {
    const path = join(dir, 'db.sqlite');
    const handle = openDb(path);
    handle.db.exec(LEGACY_TABLE);
    handle.db.prepare(SIMPLE_INSERT).run('c-1', '第一条', 100, 200, 0);
    exportLegacyConversations(handle.db);
    handle.close();

    const rows = readLegacyConversationArchive(dir);
    const store = new ConversationStore(workspace);
    expect(importLegacyConversationRows(store, rows)).toBe(1);
    expect(importLegacyConversationRows(store, rows)).toBe(0);
    const conv = store.get('c-1');
    expect(conv?.title).toBe('第一条');
    expect(conv?.createdAt).toBe(100);
    expect(conv?.updatedAt).toBe(200);
  });

  it('keeps the archive when the import fails so the next boot can retry', () => {
    const path = join(dir, 'db.sqlite');
    const handle = openDb(path);
    handle.db.exec(LEGACY_TABLE);
    handle.db.prepare(SIMPLE_INSERT).run('c-1', '第一条', 100, 200, 0);
    exportLegacyConversations(handle.db);
    handle.close();
    const archive = legacyConversationArchivePath(dir);
    const before = readFileSync(archive, 'utf8');
    const rows = readLegacyConversationArchive(dir);
    const broken = {
      get: () => undefined,
      restoreFromHistory: () => {
        throw new Error('boom');
      },
    } as unknown as ConversationStore;
    expect(() => importLegacyConversationRows(broken, rows)).toThrow();
    expect(existsSync(archive)).toBe(true);
    expect(readFileSync(archive, 'utf8')).toBe(before);
  });

  it('ignores a missing archive', () => {
    expect(readLegacyConversationArchive(dir)).toEqual([]);
  });
});
