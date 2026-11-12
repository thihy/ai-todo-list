// v37 迁移：任务数据（todos 表 + tags 表）从 SQLite 搬进任务目录的 todo.json。
//
// 迁移之前，任务散落在两张表里：
//
//   todos  任务字段（标题 / 状态 / 优先级 / 时间戳 / 父子关系 / 归档删除标记…）
//   tags   任务↔标签关联
//
// 之后任务只有一个家：{taskDir}/todo.json。目录里住着任务，文件里记着
// 任务长什么样 —— 改任务不再需要「数据库 + 文件」两处同步。
//
// 迁移分两步（理由同 v34 / v35 / v36）：
//   1. 迁移期（这里）：把两张表的内容导出成
//      `{dataDir}/migration-backups/tasks-v37.json`，然后删表。
//   2. bootstrap 期（src/main/index.ts）：读归档 → 解析/创建任务目录 →
//      写进 todo.json → 删归档。
//
// 为什么不在迁移里直接写 todo.json：迁移期拿不到「任务 → 目录」的解析器
// —— 而目录名不能凭标题重算（改过名的任务要留在原目录里）。
//
// 崩溃安全：归档还在就说明第 2 步没跑完，下次启动再并一次（按 id 幂等）。

import type Database from 'better-sqlite3';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { Priority, TodoKind, TodoStatus, ULID } from '../../shared/todo-types';
import type { TaskMeta } from '../files/task-meta';

/** 一条任务在旧表里的全部字段。 */
export interface LegacyTaskRow {
  id: ULID;
  kind: TodoKind;
  title: string;
  status: TodoStatus;
  priority: Priority;
  tags: string[];
  dueAt: number | null;
  createdAt: number;
  updatedAt: number;
  doneAt: number | null;
  cancelledAt: number | null;
  plannedFor: string | null;
  progress: number;
  parentId: ULID | null;
  archivedAt: number | null;
  deletedAt: number | null;
  selectedDocTab: string | null;
  metadata: Record<string, string>;
  /**
   * 旧库里记着的目录名（todos.storage_dir）。
   *
   * 迁移必须**沿用**它 —— 目录名不是随标题重算的：用户改过几次标题的
   * 任务，文档还躺在老目录里。搬到一个新目录 = 文档失联。
   */
  storageDir: string | null;
}

const ARCHIVE_DIR = 'migration-backups';
const ARCHIVE_NAME = 'tasks-v37.json';

/** 归档文件的绝对路径（数据目录下）。 */
export function legacyTaskArchivePath(rootDir: string): string {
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
 * 导出 todos + tags 两张表的内容并删表。
 *
 * 表不存在时什么都不做（新库、或已经迁过的库）。
 */
export function exportLegacyTaskRows(db: Database.Database): void {
  const hasTodos = tableExists(db, 'todos');
  const hasTags = tableExists(db, 'tags');
  if (!hasTodos && !hasTags) return;

  const tasks: LegacyTaskRow[] = [];
  if (hasTodos) {
    const columns = columnsOf(db, 'todos');
    const has = (name: string): boolean => columns.includes(name);
    const rows = db
      .prepare<[], Record<string, unknown>>('SELECT * FROM todos')
      .all();
    for (const row of rows) {
      tasks.push({
        id: String(row.id),
        kind: row.kind === 'group' ? 'group' : 'task',
        title: typeof row.title === 'string' ? row.title : '',
        status: (row.status as TodoStatus) ?? 'next',
        priority: (row.priority as Priority) ?? 'low',
        tags: [],
        dueAt: typeof row.due_at === 'number' ? row.due_at : null,
        createdAt: typeof row.created_at === 'number' ? row.created_at : Date.now(),
        updatedAt: typeof row.updated_at === 'number' ? row.updated_at : Date.now(),
        doneAt: typeof row.done_at === 'number' ? row.done_at : null,
        cancelledAt: has('cancelled_at') && typeof row.cancelled_at === 'number' ? row.cancelled_at : null,
        plannedFor: typeof row.planned_for === 'string' ? row.planned_for : null,
        progress: typeof row.progress === 'number' ? row.progress : 0,
        parentId: typeof row.parent_id === 'string' ? row.parent_id : null,
        archivedAt: typeof row.archived_at === 'number' ? row.archived_at : null,
        deletedAt: typeof row.deleted_at === 'number' ? row.deleted_at : null,
        selectedDocTab:
          has('selected_doc_tab') && typeof row.selected_doc_tab === 'string'
            ? row.selected_doc_tab
            : null,
        metadata: parseMetadata(row.metadata_json),
        storageDir:
          has('storage_dir') && typeof row.storage_dir === 'string' && row.storage_dir
            ? row.storage_dir
            : null,
      });
    }
  }

  if (hasTags) {
    const tagRows = db
      .prepare<[], { todo_id: string; tag: string }>('SELECT todo_id, tag FROM tags')
      .all();
    const byId = new Map(tasks.map((task) => [task.id, task]));
    for (const row of tagRows) {
      const task = byId.get(row.todo_id);
      if (!task || !row.tag) continue;
      if (!task.tags.includes(row.tag)) task.tags.push(row.tag);
    }
  }

  if (tasks.length) {
    const root = dirname(db.name);
    const dir = join(root, ARCHIVE_DIR);
    mkdirSync(dir, { recursive: true });
    // 归档只是迁移途中的中转站，不是长期备份 —— bootstrap 会消费掉它。
    writeFileSync(
      join(dir, ARCHIVE_NAME),
      JSON.stringify({ version: 1, tasks }, null, 2),
      'utf8',
    );
  }

  // tags 先删 —— 它是 todos 的子表（外键 CASCADE），先删干净再删父表。
  db.exec('DROP TABLE IF EXISTS tags;');
  db.exec('DROP TABLE IF EXISTS todos_fts;');
  db.exec('DROP TABLE IF EXISTS todos;');
}

function parseMetadata(raw: unknown): Record<string, string> {
  if (typeof raw !== 'string' || !raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string') out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * 把归档里的任务并进任务目录的 todo.json。
 *
 * 幂等：按 id 去重 —— 已经并进去的任务不重复处理。
 * 任务目录：优先用已有的（任务目录里已经有 todo.json 说明这个任务已经
 * 在文件里了）；没有就按「id 前六位 + 标题 slug」新建一个。
 *
 * 返回并入的任务数。
 */
export function importLegacyTaskRows(
  store: {
    dirOf: (id: ULID) => string | null;
    create: (dir: string, meta: TaskMeta) => TaskMeta;
    preferredDirName: (id: ULID, title: string) => string;
    todosDirPath: () => string;
    read: (id: ULID) => TaskMeta;
  },
  rows: LegacyTaskRow[],
): number {
  let imported = 0;
  for (const row of rows) {
    if (store.dirOf(row.id)) continue;
    // 沿用旧目录（如果还在）；否则按「id 前六位 + 标题 slug」新建一个。
    const legacyDir = row.storageDir
      ? join(store.todosDirPath(), basename(row.storageDir))
      : null;
    const dir =
      legacyDir && existsSync(legacyDir)
        ? legacyDir
        : join(store.todosDirPath(), store.preferredDirName(row.id, row.title));
    const meta: TaskMeta = {
      id: row.id,
      kind: row.kind,
      title: row.title,
      status: row.status,
      priority: row.priority,
      tags: [...row.tags],
      dueAt: row.dueAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      doneAt: row.doneAt,
      cancelledAt: row.cancelledAt,
      plannedFor: row.plannedFor,
      progress: row.progress,
      parentId: row.parentId,
      archivedAt: row.archivedAt,
      deletedAt: row.deletedAt,
      selectedDocTab: row.selectedDocTab,
      metadata: row.metadata,
      links: [],
      attachments: [],
      progressLog: [],
      documents: [],
    };
    store.create(dir, meta);
    imported += 1;
  }
  return imported;
}

/**
 * 读回归档内容。没有归档（从未迁移过 / 已经迁完）时返回空数组。
 */
export function readLegacyTaskArchive(rootDir: string): LegacyTaskRow[] {
  const path = legacyTaskArchivePath(rootDir);
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { tasks?: LegacyTaskRow[] };
    if (!Array.isArray(parsed.tasks)) return [];
    return parsed.tasks.filter((task) => task && typeof task.id === 'string' && task.id.length > 0);
  } catch {
    return [];
  }
}
