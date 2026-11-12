// Boot-time sweep: migrate a pre-refactor (v1) data dir into the per-task
// layout (v2).
//
// v1 layout:
//   {dataDir}/todos/{ulid}.md             ← todo body (no front-matter post-gray-matter-removal)
//   {dataDir}/drawings/{ulid}/{drawingId}.excalidraw
//   {dataDir}/drawings/thumbs/{drawingId}.thumb.png
//   {dataDir}/inbox-attachments/{uuid}-{name}
//
// v2 layout (post-refactor):
//   {dataDir}/todos/{slug}/
//     todo.json
//     progress.md
//     {docTitle}.md | {drawingTitle}.excalidraw
//     thumbs/{drawingId}.thumb.png
//     attachments/{uuid}-{name}
//
// Idempotent: writes a marker file when done; subsequent boots return early.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type Database from 'better-sqlite3';
import * as paths from './paths';
import { logger } from '../logger';
import * as gitHistory from '../git-history';
import type { TaskMetaStore } from './task-meta';

const MARKER_FILENAME = '.layout-migration-v1';

export interface MigrationResult {
  migrated: number;
  skipped: number;
  failed: number;
  /** True when the sweep actually moved files; false when it was a no-op
   *  (already migrated, or no v1 files present). */
  didWork: boolean;
}

export interface MigrationOpts {
  dataDir: string;
  todosDir: string;
  /** Legacy flat drawings root. Migration moves files OUT of here. */
  drawingsDir: string;
  /** Legacy flat attachments root. Migration moves files OUT of here. */
  attachmentsDir: string;
  /** 遗留库句柄 —— 1.1.0 起新装没有库；老库也只用于查 v36 前的附件归属。 */
  db?: Database.Database;
  /** 任务元数据存储（v37 起）—— 用来查「这个任务有没有已经在文件里」。
   *  没有它时按 id 前六位 + 标题 slug 新建目录。 */
  taskMeta?: TaskMetaStore;
  /** Fired when git mv operations actually happened, so the caller can
   *  commit a bridge commit (see plan §6). */
  onGitBridge?: (relpaths: string[]) => void | Promise<void>;
}

export async function migrateV1Layout(opts: MigrationOpts): Promise<MigrationResult> {
  const markerPath = join(opts.dataDir, MARKER_FILENAME);
  if (existsSync(markerPath)) {
    logger.info('migrateV1Layout: already migrated, skipping');
    return { migrated: 0, skipped: 0, failed: 0, didWork: false };
  }

  const result: MigrationResult = { migrated: 0, skipped: 0, failed: 0, didWork: false };
  const gitMovedRelpaths: string[] = [];

  // v1 布局的任务还没有任何文件记录（todo.json 是 v36 才有的）——
  // 所以这一步得自己把目录定出来：先看文件层认不认识这个 id，认识就
  // 用它原来的目录（v37 迁移已经建好了），不认识就按「id 前六位 +
  // 标题 slug」新建一个。
  const resolveLegacyDir = (ulid: string, title: string): string => {
    const known = opts.taskMeta?.dirOf(ulid);
    if (known) {
      mkdirSync(known, { recursive: true });
      return known;
    }
    const dir = join(
      opts.todosDir,
      `${ulid.slice(0, 6)}-${paths.slugify(title || paths.UNTITLED_SLUG)}`,
    );
    mkdirSync(dir, { recursive: true });
    return dir;
  };

  // ---- Step 1: legacy {todosDir}/{ulid}.md → {todosDir}/{slug}/progress.md ----
  try {
    const legacyFiles = readdirSync(opts.todosDir).filter((f) => f.endsWith('.md'));
    for (const fname of legacyFiles) {
      const fullOld = join(opts.todosDir, fname);
      const ulid = fname.replace(/\.md$/, '');
      // The `todos` table stores one row per task with all scalar fields;
      // tags live in a separate `tags` table and are intentionally NOT
      // mirrored into todo.json here (the snapshot is best-effort metadata
      // for the file explorer + git — DB is the source of truth).
      // v37 起任务数据住在 todo.json 里 —— 这份 v1 布局的数据目录里
      // 通常还没有任务目录，所以标题等字段用兜底值。
      const title = paths.UNTITLED_SLUG;
      const taskDir = resolveLegacyDir(ulid, title);
      const todoJsonPath = paths.todoJsonPath(taskDir);
      const newBodyPath = paths.progressFile(taskDir);
      // 「已经搬过了」的判据是**正文文件在不在**，不是 todo.json 在不在 ——
      // v37 起每个任务都有 todo.json，拿它当判据会让整个扫面变成空转，
      // v1 的散落正文永远搬不进任务目录。
      if (existsSync(newBodyPath)) {
        result.skipped++;
        continue; // 正文已经在任务目录里了
      }
      // Move the body file.
      const oldBody = readFileSync(fullOld, 'utf8');
      mkdirSync(taskDir, { recursive: true });
      if (!existsSync(newBodyPath)) writeFileSync(newBodyPath, oldBody, { encoding: 'utf8', flag: 'wx' });
      rmSync(fullOld);
      // todo.json snapshot — keys mirror the shared `Todo` shape so a future
      // import path can re-hydrate the row verbatim. `tags` left as [] —
      // readers should consult the DB for the authoritative list.
      // todo.json —— v37 起这是任务存在的证明。写完之后这个任务就
      // 进文件层的索引了（store.create 会登记 id → 目录）。
      const legacyMeta = {
        id: ulid,
        kind: 'task' as const,
        title,
        status: 'next' as const,
        priority: 'low' as const,
        tags: [],
        dueAt: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        doneAt: null,
        cancelledAt: null,
        plannedFor: null,
        progress: 0,
        parentId: null,
        archivedAt: null,
        deletedAt: null,
        selectedDocTab: null,
        metadata: {},
        links: [],
        attachments: [],
        progressLog: [],
        documents: [],
      };
      if (existsSync(todoJsonPath)) {
        // 任务已经在文件层了（v37 迁移建好的）—— 别覆盖它。
      } else if (opts.taskMeta) {
        opts.taskMeta.create(taskDir, legacyMeta);
      } else {
        writeFileSync(todoJsonPath, JSON.stringify(legacyMeta, null, 2), 'utf8');
      }
      // git mv so history follows the file across the rename.
      try {
        const moved = await gitHistory.mv(opts.todosDir, fname, join(basename(taskDir), 'progress.md'));
        if (moved) gitMovedRelpaths.push(join(basename(taskDir), 'progress.md'));
      } catch (err) {
        logger.warn(`migrateV1Layout: git mv failed for ${fname}: ${(err as Error).message}`);
      }
      result.migrated++;
      result.didWork = true;
    }
  } catch (err) {
    logger.warn(`migrateV1Layout: todos sweep failed: ${(err as Error).message}`);
    result.failed++;
  }

  // ---- Step 2: legacy drawings/{todoId}/{drawingId}.excalidraw ----
  try {
    if (existsSync(opts.drawingsDir)) {
      const perTodo = readdirSync(opts.drawingsDir, { withFileTypes: true }).filter((d) => d.isDirectory());
      for (const dirent of perTodo) {
        const todoId = dirent.name;
        const todoDir = resolveLegacyDir(todoId, paths.UNTITLED_SLUG);
        const drawingFiles = readdirSync(join(opts.drawingsDir, todoId));
        for (const f of drawingFiles) {
          const oldPath = join(opts.drawingsDir, todoId, f);
          // thumbs go to thumbs/{drawingId}.thumb.png; scenes go to
          // {titleSlug}.excalidraw (rename via DB lookup below).
          let newPath: string;
          if (f.endsWith('.thumb.png')) {
            const drawingId = f.replace(/\.thumb\.png$/, '');
            newPath = paths.thumbFile(todoDir, drawingId);
          } else if (f.endsWith('.excalidraw')) {
            // DB drawing state was exported before removal in schema v24.
            newPath = join(todoDir, f);
          } else {
            continue;
          }
          try {
            // Make the immediate parent of the destination (the task dir
            // itself, or its thumbs/ subdir) so renameSync doesn't ENOENT.
            mkdirSync(dirname(newPath), { recursive: true });
            renameSync(oldPath, newPath);
            result.migrated++;
            result.didWork = true;
          } catch (err) {
            logger.warn(`migrateV1Layout: drawing rename failed (${oldPath} → ${newPath}): ${(err as Error).message}`);
            result.failed++;
          }
        }
      }
    }
  } catch (err) {
    logger.warn(`migrateV1Layout: drawings sweep failed: ${(err as Error).message}`);
    result.failed++;
  }

  // ---- Step 3: legacy inbox-attachments/{uuid}-{name} → {taskDir}/attachments/ ----
  //
  // v36 起附件记录住在任务目录的 todo.json 里，`inbox_attachments` 表已经
  // 退休 —— 没有它就查不出「这个文件属于哪个任务」，这一步只能跳过。
  try {
    const hasAttachmentTable = Boolean(
      opts.db?.prepare<[], { name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'inbox_attachments'",
        )
        .get(),
    );
    if (!hasAttachmentTable) {
      logger.warn('migrateV1Layout: inbox_attachments table retired — skipping the flat attachment sweep');
    } else if (existsSync(opts.attachmentsDir)) {
      const files = readdirSync(opts.attachmentsDir);
      for (const f of files) {
        const oldPath = join(opts.attachmentsDir, f);
        // Look up which task owns this attachment.
        const row = opts.db
          ?.prepare<[string], { todo_id: string }>('SELECT todo_id FROM inbox_attachments WHERE file_path = ?')
          .get(oldPath);
        if (!row) {
          // Orphaned file: leave it; the next sweep won't find it either.
          continue;
        }
        const todoDir = resolveLegacyDir(row.todo_id, paths.UNTITLED_SLUG);
        const newPath = paths.attachmentFile(todoDir, f);
        try {
          renameSync(oldPath, newPath);
          opts.db?.prepare('UPDATE inbox_attachments SET file_path = ? WHERE file_path = ?').run(newPath, oldPath);
          result.migrated++;
          result.didWork = true;
        } catch (err) {
          logger.warn(`migrateV1Layout: attachment rename failed (${oldPath} → ${newPath}): ${(err as Error).message}`);
          result.failed++;
        }
      }
    }
  } catch (err) {
    logger.warn(`migrateV1Layout: attachments sweep failed: ${(err as Error).message}`);
    result.failed++;
  }

  // ---- Step 4: git bridge commit (if any renames happened inside the repo) ----
  if (gitMovedRelpaths.length > 0 && opts.onGitBridge) {
    try {
      await opts.onGitBridge(gitMovedRelpaths);
    } catch (err) {
      logger.warn(`migrateV1Layout: git bridge commit failed: ${(err as Error).message}`);
    }
  }

  // ---- Step 5: write marker so we don't run again ----
  if (result.didWork) {
    writeFileSync(markerPath, new Date().toISOString(), 'utf8');
    logger.info(
      `migrateV1Layout: migrated=${result.migrated} skipped=${result.skipped} failed=${result.failed}`,
    );
  } else {
    // No files were moved. This covers two cases: a clean (post-migration)
    // data dir with zero v1 files, or every legacy file already skipped
    // because its target todo.json pre-existed. Either way the sweep is
    // done — write the marker so we don't re-scan on every boot.
    writeFileSync(markerPath, new Date().toISOString(), 'utf8');
    logger.info(
      `migrateV1Layout: nothing to move (skipped=${result.skipped}, failed=${result.failed}), marker written`,
    );
  }

  return result;
}
