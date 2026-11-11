// Rename hooks — best-effort per-task file moves when a TODO or one of its
// documents gets renamed. The DB is the source of truth and is always updated
// first; on-disk moves are fire-and-forget so a transient filesystem error
// (locked file, missing parent, permissions) doesn't roll back the rename.

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import type { TodoKind } from '../../shared/todo-types';
import { logger } from '../logger';
import { TaskDirectoryStore } from './task-directories';
import { mergeTaskSnapshot, type TaskMetaStore } from './task-meta';

/** Rename a task's per-task directory + rewrite the attachment file paths
 *  that lived under the old dir so they point at the new dir. All file ops
 *  are best-effort: any failure is logged + swallowed so the caller's DB
 *  update (which has already happened) isn't rolled back.
 *
 *  Returns whether the on-disk rename succeeded — useful for tests. The path
 *  rewrite always runs (because the DB has the new title and the old
 *  absolute paths are now stale regardless of the file move). */
export function renameTaskDir(opts: {
  db: Database.Database;
  todosDir: string;
  todoId: string;
  oldTitle: string;
  newTitle: string;
  taskDirectories?: TaskDirectoryStore;
  /** 任务元数据存储（v36 起附件记录住在 todo.json 里）。 */
  taskMeta?: TaskMetaStore;
}): { dirRenamed: boolean; pathsUpdated: number } {
  const { db, todoId, newTitle } = opts;
  const taskDirectories = opts.taskDirectories ?? new TaskDirectoryStore(db, opts.todosDir);
  const move = taskDirectories.rename(todoId, newTitle);

  // Rewrite the attachment file paths that pointed under oldDir so they
  // point under the (possibly new) dir. Without this, attachments created
  // before a rename would dangle on disk and the attachment:// protocol
  // would 404 on them.
  const pathsUpdated = move.dirRenamed
    ? rewriteAttachmentPaths(opts.taskMeta, todoId, move.oldDir, move.newDir)
    : 0;

  return { dirRenamed: move.dirRenamed, pathsUpdated };
}

function rewriteAttachmentPaths(
  taskMeta: TaskMetaStore | undefined,
  todoId: string,
  oldDir: string,
  newDir: string,
): number {
  if (!taskMeta) return 0;
  if (oldDir === newDir) return 0;
  const oldPrefix = join(oldDir, 'attachments') + (oldDir.includes('\\') ? '\\' : '/');
  let updated = 0;
  taskMeta.update(todoId, (meta) => {
    meta.attachments = meta.attachments.map((item) => {
      if (!item.filePath.startsWith(oldPrefix)) return item;
      const remainder = item.filePath.slice(oldPrefix.length);
      updated += 1;
      return { ...item, filePath: join(newDir, 'attachments', remainder) };
    });
  });
  return updated;
}

/** Write a snapshot of a task's metadata to {taskDir}/todo.json. Best-effort;
 *  the DB is authoritative and the file is a backup for file explorer + git.
 *
 *  v36 起 todo.json 还装着任务子数据（链接 / 附件 / 进展时间线）——
 *  写快照时**不能**把它们冲掉。 */
export function writeTodoJson(
  taskDir: string,
  todo: { kind?: TodoKind; metadata?: Record<string, string>; id: string; title: string; status: string; priority: string; tags: string[]; dueAt: number | null; createdAt: number; updatedAt: number; doneAt: number | null; plannedFor: string | null },
): void {
  try {
    mkdirSync(taskDir, { recursive: true });
    mergeTaskSnapshot(taskDir, todo as unknown as Record<string, unknown>);
  } catch (err) {
    logger.warn(`writeTodoJson(${taskDir}) failed: ${(err as Error).message}`);
  }
}
