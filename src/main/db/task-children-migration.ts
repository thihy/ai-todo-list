// v36 迁移：任务子数据（链接 / 附件 / 进展时间线）从 SQLite 搬进
// {taskDir}/todo.json。
//
// 这三组数据以前是 todo_links / inbox_attachments / progress_log 三张表。
// 它们是**任务数据**，跟任务目录一起搬：任务改名时一起走，备份时一起被
// 拷走，用户在文件管理器里也能看见。
//
// 为什么不直接在迁移里写 todo.json：迁移期拿不到「任务 → 目录」的解析器
// （TaskDirectoryStore），而目录名不能凭标题重算。所以分两步：
//
//   1. 迁移期（这里）：把三张表的内容导出成
//      `{dataDir}/migration-backups/task-children-v36.json`，然后删表。
//   2. bootstrap 期（src/main/index.ts）：读归档 → 解析任务目录 → 并进
//      todo.json → 删归档。
//
// 崩溃安全：归档还在就说明第 2 步没跑完，下次启动再并一次（按 id 去重，
// 幂等）。

import type Database from 'better-sqlite3';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AppLinkSnapshot, DirectAppLink } from '../../shared/app-links';
import type { InboxAttachment, ProgressLogEntry, TodoLink, ULID } from '../../shared/todo-types';

export interface LegacyTaskChildren {
  links: TodoLink[];
  attachments: InboxAttachment[];
  progressLog: ProgressLogEntry[];
}

const ARCHIVE_DIR = 'migration-backups';
const ARCHIVE_NAME = 'task-children-v36.json';

/** 归档文件的绝对路径（数据目录下）。 */
export function legacyTaskChildrenArchivePath(rootDir: string): string {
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

/**
 * 导出三张旧表的内容并删表。表不存在时什么都不做（新库、或已经迁过的库）。
 */
export function exportLegacyTaskChildren(db: Database.Database): void {
  const hasLinks = tableExists(db, 'todo_links');
  const hasAttachments = tableExists(db, 'inbox_attachments');
  const hasProgress = tableExists(db, 'progress_log');
  if (!hasLinks && !hasAttachments && !hasProgress) return;

  const tasks = new Map<string, LegacyTaskChildren>();

  const bucket = (todoId: string): LegacyTaskChildren => {
    let entry = tasks.get(todoId);
    if (!entry) {
      entry = { links: [], attachments: [], progressLog: [] };
      tasks.set(todoId, entry);
    }
    return entry;
  };

  if (hasLinks) {
    // app_link_json 是 v29 才补的列 —— 老库上不一定有，没有就当没有快照。
    const linkColumns = db.prepare('PRAGMA table_info(todo_links)').all() as Array<{ name: string }>;
    const hasAppLinkColumn = linkColumns.some((column) => column.name === 'app_link_json');
    const rows = db
      .prepare<
        [],
        {
          id: string;
          todo_id: string;
          title: string | null;
          url: string;
          description: string | null;
          created_at: number;
          updated_at: number;
          app_link_json: string | null;
        }
      >(
        hasAppLinkColumn
          ? 'SELECT id, todo_id, title, url, description, created_at, updated_at, app_link_json FROM todo_links'
          : 'SELECT id, todo_id, title, url, description, created_at, updated_at, NULL AS app_link_json FROM todo_links',
      )
      .all();
    for (const row of rows) {
      const link: TodoLink = {
        id: row.id,
        todoId: row.todo_id,
        title: row.title,
        url: row.url,
        description: row.description,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
      const metadata = parseAppLink(row.app_link_json);
      if (metadata?.appLink) link.appLink = metadata.appLink;
      if (metadata?.directAppLink) link.directAppLink = metadata.directAppLink;
      bucket(row.todo_id).links.push(link);
    }
  }

  if (hasAttachments) {
    const rows = db
      .prepare<
        [],
        { id: string; todo_id: string; file_path: string; mime: string; created_at: number }
      >('SELECT id, todo_id, file_path, mime, created_at FROM inbox_attachments')
      .all();
    for (const row of rows) {
      bucket(row.todo_id).attachments.push({
        id: row.id,
        todoId: row.todo_id,
        filePath: row.file_path,
        mime: row.mime,
        createdAt: row.created_at,
      });
    }
  }

  if (hasProgress) {
    const rows = db
      .prepare<
        [],
        { id: string; todo_id: string; percent: number; note: string | null; created_at: number }
      >('SELECT id, todo_id, percent, note, created_at FROM progress_log')
      .all();
    for (const row of rows) {
      bucket(row.todo_id).progressLog.push({
        id: row.id,
        todoId: row.todo_id,
        percent: row.percent,
        note: row.note,
        createdAt: row.created_at,
      });
    }
  }

  if (tasks.size) {
    const root = dirname(db.name);
    const dir = join(root, ARCHIVE_DIR);
    mkdirSync(dir, { recursive: true });
    // 归档只是迁移途中的中转站，不是长期备份 —— 它会被 bootstrap 消费掉。
    writeFileSync(
      join(dir, ARCHIVE_NAME),
      JSON.stringify({ version: 1, tasks: Object.fromEntries(tasks) }, null, 2),
      'utf8',
    );
  }

  db.exec('DROP TABLE IF EXISTS todo_links;');
  db.exec('DROP TABLE IF EXISTS inbox_attachments;');
  db.exec('DROP TABLE IF EXISTS progress_log;');
}

function parseAppLink(raw: string | null): { appLink?: AppLinkSnapshot; directAppLink?: DirectAppLink } | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as AppLinkSnapshot | { direct: DirectAppLink };
    if (parsed && 'app' in parsed) return { appLink: parsed };
    if (parsed && 'direct' in parsed) return { directAppLink: parsed.direct };
    return null;
  } catch {
    return null;
  }
}

/**
 * 读回归档内容。没有归档（从未迁移过 / 已经迁完）时返回空对象。
 */
export function readLegacyTaskChildrenArchive(rootDir: string): Record<string, LegacyTaskChildren> {
  const path = legacyTaskChildrenArchivePath(rootDir);
  if (!existsSync(path)) return {};
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as {
      tasks?: Record<string, LegacyTaskChildren>;
    };
    if (!parsed.tasks || typeof parsed.tasks !== 'object') return {};
    const out: Record<string, LegacyTaskChildren> = {};
    for (const [todoId, entry] of Object.entries(parsed.tasks)) {
      out[todoId] = {
        links: Array.isArray(entry.links) ? entry.links : [],
        attachments: Array.isArray(entry.attachments) ? entry.attachments : [],
        progressLog: Array.isArray(entry.progressLog) ? entry.progressLog : [],
      };
    }
    return out;
  } catch {
    return {};
  }
}

/** 把归档里的子数据并进任务的 todo.json（幂等：按 id 去重）。 */
export function importLegacyTaskChildren(
  store: { update: (todoId: ULID, mutate: (meta: { links: TodoLink[]; attachments: InboxAttachment[]; progressLog: ProgressLogEntry[] }) => void) => void },
  tasks: Record<string, LegacyTaskChildren>,
): number {
  let imported = 0;
  for (const [todoId, children] of Object.entries(tasks)) {
    try {
      store.update(todoId as ULID, (meta) => {
        const linkIds = new Set(meta.links.map((link) => link.id));
        for (const link of children.links) {
          if (linkIds.has(link.id)) continue;
          linkIds.add(link.id);
          meta.links.push(link);
          imported += 1;
        }
        const attachmentIds = new Set(meta.attachments.map((item) => item.id));
        for (const attachment of children.attachments) {
          if (attachmentIds.has(attachment.id)) continue;
          attachmentIds.add(attachment.id);
          meta.attachments.push(attachment);
          imported += 1;
        }
        const progressIds = new Set(meta.progressLog.map((entry) => entry.id));
        for (const entry of children.progressLog) {
          if (progressIds.has(entry.id)) continue;
          progressIds.add(entry.id);
          meta.progressLog.push(entry);
          imported += 1;
        }
      });
    } catch {
      // 这个任务在文件层不存在（孤儿记录）—— 跳过，别让一条孤儿拖垮整批。
      continue;
    }
  }
  return imported;
}
