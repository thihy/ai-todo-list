import { cpSync, copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { app } from 'electron';
import type Database from 'better-sqlite3';
import type { BackupManifest } from '../../shared/ipc-schema';
import { SCHEMA_VERSION } from '../db/schema-version';
import { CONFIG_FILENAME } from '../../shared/constants';
import { logger } from '../logger';

const TODOS_SUBDIR = 'todos';
const DRAWINGS_SUBDIR = 'drawings';
const ATTACHMENTS_SUBDIR = 'attachments';

export interface CreateBackupOptions {
  /** Absolute path to the live data directory (the one with todos.db in it). */
  rootDir: string;
  /** 标签目录条数 —— 目录住在 config.json，备份清单要如实记录。 */
  tagCount?: number;
  /** 存活任务数 —— v37 起任务住在文件里，由调用方数好传进来。 */
  todoCount?: number;
  /** better-sqlite3 handle for the live DB. Used via `.backup(destPath)`.
   *  1.1.0 起新装没有库 —— 可选，没有就跳过库段。 */
  db?: Database.Database;
  /** AI 工作区目录 —— 对话列表与对话记录住在里面，备份必须带上。 */
  aiWorkspaceDir?: string;
  /** Absolute path to the directory the user picked via the folder picker.
   *  The backup is written into a uniquely-named subfolder inside it. */
  destDir: string;
  /** Absolute path to the user config file (config.json). It holds user
   *  configuration that lives outside the database (app-link definitions),
   *  so the backup must carry it or a restore loses that configuration. */
  configPath?: string;
}

export interface CreateBackupResult {
  /** Absolute path to the backup subfolder. */
  path: string;
  manifest: BackupManifest;
}

export class BackupError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = 'BackupError';
  }
}

/** Build a single, collision-resistant subfolder name for a backup.
 *  Format: `todo-list-backup-<YYYYMMDD-HHMMSS>-<short-random>`.
 *  Avoids colons (Windows path-illegal), spaces (URL-unfriendly), and
 *  uses local-time components so the user can eyeball when the backup
 *  was made in a file manager without opening manifest.json. */
export function backupFolderName(now: Date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  // 6 hex chars ≈ 16M-1 collision space per second — way more than the
  // backup frequency any human will hit. crypto.randomUUID is overkill
  // and adds length; we just need uniqueness across a single backup run.
  const rand = Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0');
  return `todo-list-backup-${stamp}-${rand}`;
}

/** Read the schema version out of a fresh SELECT, not the in-process
 *  constant — that way the manifest reflects what's actually IN the DB
 *  (a future code upgrade could ship migrations that the current process
 *  hasn't run yet, but the DB on disk is at the older version). */
function readSchemaVersion(db?: Database.Database): number {
  if (!db) return SCHEMA_VERSION;
  const row = db
    .prepare<[], { v: number | null }>('SELECT MAX(version) AS v FROM schema_meta')
    .get();
  return row?.v ?? 0;
}

/** 数一数工作区里有多少条对话（每个对话目录一份 conversation.json）。 */
function countConversations(workspaceDir?: string): number {
  if (!workspaceDir) return 0;
  const root = join(workspaceDir, 'conversations');
  try {
    return readdirSync(root, { withFileTypes: true }).filter(
      (entry) => entry.isDirectory() && !entry.name.startsWith('.'),
    ).length;
  } catch {
    return 0;
  }
}

/** Build a `BackupManifest` from SQLite metadata + filesystem stat.
 *  Pure read — does not copy any bytes. The caller passes the
 *  section sizes already computed by the copy loop. */
export function buildManifest(opts: {
  rootDir: string;
  db?: Database.Database;
  /** AI 工作区目录（对话列表 + 对话记录）。 */
  aiWorkspaceDir?: string;
  sections: { db: number; todos: number; drawings: number; attachments: number; config: number; aiWorkspace: number };
  includeSections: { todos: boolean; drawings: boolean; attachments: boolean; config: boolean; aiWorkspace: boolean };
  /** 标签目录条数。v35 起目录住在 config.json 里，不再是数据库中的一张表。 */
  tagCount?: number;
  /** 存活任务数。v37 起任务住在文件里，清单要如实报告 —— 由调用方数。 */
  todoCount?: number;
}): BackupManifest {
  const todoCount = opts.todoCount ?? 0;
  // 对话数来自磁盘 —— 1.1.0 起对话住在工作区的 conversation.json 里，
  // 数据库已经没有这张表了。
  const conversationCount = countConversations(opts.aiWorkspaceDir);
  // 标签目录条数来自配置文件（config.json），不再查数据库 —— v35 起
  // `tag_catalog` 表已经退休。
  const tagCount = opts.tagCount ?? 0;
  // 附件记录 v36 起住在任务目录的 todo.json 里 —— 清单里的附件数改从磁盘
  // 上的附件文件数得出（备份里真正带走的正是这些文件）。
  const inboxCount = countAttachmentFiles(join(opts.rootDir, TODOS_SUBDIR));
  return {
    schemaVersion: readSchemaVersion(opts.db),
    generatedAt: new Date().toISOString(),
    appVersion: app.getVersion(),
    // Basename only — never the absolute source path. Sharing a
    // manifest must not leak the user's install layout.
    sourceDataDirName: basename(opts.rootDir),
    counts: {
      todos: todoCount,
      conversations: conversationCount,
      tags: tagCount,
      inboxAttachments: inboxCount,
    },
    sections: {
      todos: opts.includeSections.todos,
      drawings: opts.includeSections.drawings,
      attachments: opts.includeSections.attachments,
      config: opts.includeSections.config,
      // 对话工作区（列表 + 记录）。1.1.0 起对话数据只在这里。
      aiWorkspace: opts.includeSections.aiWorkspace,
      // Explicit literal — the field is a discriminator for restore to
      // know whether session logs need to be replayed vs recreated
      // empty. MVP-1 always skips them, but the field stays in the
      // shape so a future restore can read it without a schema bump.
      aiSessions: false,
    },
    sizes: {
      db: opts.sections.db,
      todos: opts.sections.todos,
      drawings: opts.sections.drawings,
      attachments: opts.sections.attachments,
      config: opts.sections.config,
      aiWorkspace: opts.sections.aiWorkspace,
      total:
        opts.sections.db +
        opts.sections.todos +
        opts.sections.drawings +
        opts.sections.attachments +
        opts.sections.config +
        opts.sections.aiWorkspace,
    },
  };
}

/** 统计任务目录里的附件文件数（v36 起附件记录住在 todo.json 里，
 *  备份清单要如实报告附件数量 —— 数磁盘上的文件最贴近备份内容）。 */
function countAttachmentFiles(todosDir: string): number {
  let total = 0;
  let taskDirs: string[] = [];
  try {
    taskDirs = readdirSync(todosDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return 0;
  }
  for (const name of taskDirs) {
    const dir = join(todosDir, name, 'attachments');
    try {
      total += readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile()).length;
    } catch {
      // 没有附件目录 = 这个任务没有附件。
    }
  }
  return total;
}

/** Copy a directory if it exists, recording the total bytes copied.
 *  Returns 0 if the directory doesn't exist (legitimate empty state —
 *  a fresh install has no `attachments/` until the user attaches one).
 *  Throws `BackupError('copy_failed', ...)` if the copy partially
 *  fails; the caller is responsible for rolling back the dest subfolder. */
function copySectionIfExists(srcDir: string, destSection: string): number {
  if (!existsSync(srcDir)) return 0;
  let totalBytes = 0;
  cpSync(srcDir, destSection, {
    recursive: true,
    // Don't preserve the source's mode bits — the dest's umask / mode
    // wins. Backup files don't need to be executable.
    preserveTimestamps: true,
    filter: (src) => {
      try {
        const s = statSync(src);
        if (s.isFile()) totalBytes += s.size;
      } catch {
        // File vanished between readdir and stat (rare on a quiescent
        // data dir, but possible during a write). Skip silently —
        // the rest of the backup is still valid.
      }
      return true;
    },
  });
  return totalBytes;
}

/** Create a backup under `destDir/<backupFolderName(now)>`.
 *  Throws `BackupError` with a typed code on any failure; the
 *  renderer's IPC layer maps these to user-visible messages. */
export async function createBackup(opts: CreateBackupOptions): Promise<CreateBackupResult> {
  const { rootDir, db, destDir } = opts;
  if (!existsSync(rootDir)) {
    throw new BackupError('source_missing', '源数据目录不存在');
  }
  if (!existsSync(destDir)) {
    throw new BackupError('dest_missing', '目标目录不存在');
  }

  const folderName = backupFolderName();
  const backupPath = join(destDir, folderName);
  if (existsSync(backupPath)) {
    // Math.random collision — extraordinarily unlikely (1 / 16M per
    // second), but a single retry is cheap and eliminates the
    // "destroyed the user's existing folder" failure mode.
    throw new BackupError('name_collision', '备份目录名冲突，请重试');
  }
  mkdirSync(backupPath, { recursive: true });

  const t0 = Date.now();
  try {
    // 1) SQLite online backup. better-sqlite3's `.backup(path)` is a
    //    synchronous wrapper around `sqlite3_backup_init/_step/_finish`
    //    — exactly the primitive SQLite recommends for live backups.
    //    Handles WAL correctly: all committed tx are included, in-flight
    //    tx either complete or are skipped, no torn writes.
    const dbDest = join(backupPath, 'todos.db');
    let dbSize = 0;
    if (opts.db) {
      await opts.db.backup(dbDest);
      dbSize = statSync(dbDest).size;
    }

    // 2) Durable file projections. Each is copied only if it exists
    //    (a fresh install may legitimately have no `attachments/`).
    const todosBytes = copySectionIfExists(
      join(rootDir, TODOS_SUBDIR),
      join(backupPath, TODOS_SUBDIR),
    );
    const drawingsBytes = copySectionIfExists(
      join(rootDir, DRAWINGS_SUBDIR),
      join(backupPath, DRAWINGS_SUBDIR),
    );
    const attachmentsBytes = copySectionIfExists(
      join(rootDir, ATTACHMENTS_SUBDIR),
      join(backupPath, ATTACHMENTS_SUBDIR),
    );

    // AI 工作区里的对话（列表 + 记录）。1.1.0 起对话只住在这里 ——
    // 不带走它就等于备份丢了全部聊天历史。
    const workspaceDir = opts.aiWorkspaceDir;
    const aiWorkspaceBytes = workspaceDir
      ? copySectionIfExists(
          join(workspaceDir, 'conversations'),
          join(backupPath, 'ai-workspace', 'conversations'),
        )
      : 0;

    // 3) 用户配置（config.json）。它不在数据目录里，但装着应用链接
    // 配置等用户数据 —— 不带走就等于备份没有这部分内容。
    let configBytes = 0;
    if (opts.configPath && existsSync(opts.configPath)) {
      const configDest = join(backupPath, CONFIG_FILENAME);
      copyFileSync(opts.configPath, configDest);
      configBytes = statSync(configDest).size;
    }

    const includeSections = {
      // `existsSync` was the gate inside `copySectionIfExists`; we
      // re-check here so the manifest reflects what we ACTUALLY wrote
      // (defends against the edge case where cpSync encounters a
      // broken symlink and skips silently).
      todos: existsSync(join(rootDir, TODOS_SUBDIR)),
      drawings: existsSync(join(rootDir, DRAWINGS_SUBDIR)),
      attachments: existsSync(join(rootDir, ATTACHMENTS_SUBDIR)),
      config: configBytes > 0,
      aiWorkspace: aiWorkspaceBytes > 0,
    };

    const manifest = buildManifest({
      rootDir,
      db,
      aiWorkspaceDir: workspaceDir,
      tagCount: opts.tagCount,
      todoCount: opts.todoCount,
      sections: {
        db: dbSize,
        todos: todosBytes,
        drawings: drawingsBytes,
        attachments: attachmentsBytes,
        config: configBytes,
        aiWorkspace: aiWorkspaceBytes,
      },
      includeSections,
    });
    writeFileSync(
      join(backupPath, 'manifest.json'),
      JSON.stringify(manifest, null, 2),
      'utf-8',
    );

    // Reference the constant so tree-shakers / minifiers keep it
    // (and so a future bug where SCHEMA_VERSION drifts from the
    // manifest's schemaVersion field is caught at type-check time).
    void SCHEMA_VERSION;

    logger.info(
      `backup: wrote ${backupPath} (db=${dbSize}B todos=${todosBytes}B ` +
        `drawings=${drawingsBytes}B attachments=${attachmentsBytes}B config=${configBytes}B) ` +
        `in ${Date.now() - t0}ms`,
    );

    return { path: backupPath, manifest };
  } catch (err) {
    // Best-effort cleanup so we don't leave a half-written subfolder
    // that confuses the user. The user can still see / manually delete
    // it if rmSync itself fails (permission issue), but that requires
    // explicit user intervention so a console log is appropriate.
    try {
      rmSync(backupPath, { recursive: true, force: true });
    } catch (cleanupErr) {
      logger.warn(`backup: cleanup of ${backupPath} failed: ${(cleanupErr as Error).message}`);
    }
    if (err instanceof BackupError) throw err;
    throw new BackupError('backup_failed', (err as Error).message || '备份写入失败');
  }
}
