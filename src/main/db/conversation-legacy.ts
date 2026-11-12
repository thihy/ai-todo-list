// v38 迁移：对话列表从 SQLite 的 conversations 表搬进 ai-workspace 的
// conversation.json。
//
// 这是应用里最后一张业务表 —— 搬完之后 SQLite 只剩一张空的 schema_meta，
// 于是整个数据库文件可以在迁移完成后直接删掉（1.1.0 起新装根本不再建库）。
//
// 迁移分两步（理由同 v34 / v35 / v36 / v37）：
//   1. 迁移期（这里）：把表的内容导出成
//      `{dataDir}/migration-backups/conversations-v38.json`，然后删表。
//   2. bootstrap 期（src/main/index.ts）：读归档 → 写进
//      `<workspace>/conversations/<id>/conversation.json` → 删归档。
//
// 崩溃安全：归档还在就说明第 2 步没跑完，下次启动再并一次（按 id 幂等）。

import type Database from 'better-sqlite3';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ConversationStore } from '../files/conversation-store';

/** 一条对话在旧表里的全部字段。 */
export interface LegacyConversationRow {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  archived: boolean;
  permissionPreset: string | null;
  automationId: string | null;
  todoId: string | null;
}

const ARCHIVE_DIR = 'migration-backups';
const ARCHIVE_NAME = 'conversations-v38.json';

/** 归档文件的绝对路径（数据目录下）。 */
export function legacyConversationArchivePath(rootDir: string): string {
  return join(rootDir, ARCHIVE_DIR, ARCHIVE_NAME);
}

function tableExists(db: Database.Database, name: string): boolean {
  return Boolean(
    db
      .prepare<[string], { name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      )
      .get(name),
  );
}

function columnsOf(db: Database.Database, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
    (column) => column.name,
  );
}

/**
 * 导出 conversations 表的内容并删表。
 *
 * 表不存在时什么都不做（新库、或已经迁过的库）。
 */
export function exportLegacyConversations(db: Database.Database): void {
  if (!tableExists(db, 'conversations')) return;

  const columns = columnsOf(db, 'conversations');
  const has = (name: string): boolean => columns.includes(name);
  const rows = db.prepare<[], Record<string, unknown>>('SELECT * FROM conversations').all();
  const conversations: LegacyConversationRow[] = [];
  for (const row of rows) {
    const id = String(row.id ?? '');
    if (!id) continue;
    const createdAt = typeof row.created_at === 'number' ? row.created_at : Date.now();
    conversations.push({
      id,
      title: typeof row.title === 'string' ? row.title : '',
      createdAt,
      updatedAt: typeof row.updated_at === 'number' ? row.updated_at : createdAt,
      archived: row.archived === 1,
      permissionPreset:
        has('permission_preset') && typeof row.permission_preset === 'string'
          ? row.permission_preset
          : null,
      automationId:
        has('automation_id') && typeof row.automation_id === 'string' ? row.automation_id : null,
      todoId: has('todo_id') && typeof row.todo_id === 'string' && row.todo_id ? row.todo_id : null,
    });
  }

  if (conversations.length) {
    const root = dirname(db.name);
    const dir = join(root, ARCHIVE_DIR);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, ARCHIVE_NAME),
      JSON.stringify({ version: 1, conversations }, null, 2),
      'utf8',
    );
  }

  db.exec('DROP TABLE IF EXISTS conversations;');
}

/**
 * 把归档里的对话并进工作区。
 *
 * 幂等：按 id 去重 —— 已经并进去的对话不重复处理。
 * 返回并入的对话数。
 */
export function importLegacyConversationRows(
  store: ConversationStore,
  rows: LegacyConversationRow[],
): number {
  let imported = 0;
  for (const row of rows) {
    if (store.get(row.id)) continue;
    const restored = store.restoreFromHistory({
      id: row.id,
      title: row.title || '未命名历史对话',
      createdAt: row.createdAt,
    });
    if (!restored) continue;
    // restoreFromHistory 只写身份与标题；其余状态按旧行补齐。
    store.applyImportedState(row.id, {
      archived: row.archived,
      permissionPreset: row.permissionPreset,
      automationId: row.automationId,
      todoId: row.todoId,
      updatedAt: row.updatedAt,
    });
    imported += 1;
  }
  return imported;
}

/**
 * 读回归档内容。没有归档（从未迁移过 / 已经迁完）时返回空数组。
 */
export function readLegacyConversationArchive(rootDir: string): LegacyConversationRow[] {
  const path = legacyConversationArchivePath(rootDir);
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as {
      version?: number;
      conversations?: LegacyConversationRow[];
    };
    if (parsed.version !== 1 || !Array.isArray(parsed.conversations)) return [];
    return parsed.conversations.filter(
      (row): row is LegacyConversationRow =>
        Boolean(row) && typeof row.id === 'string' && row.id.length > 0,
    );
  } catch {
    return [];
  }
}
