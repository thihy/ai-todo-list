// Rename hooks —— 任务改名时的按任务文件搬家。
//
// v37 起任务数据住在任务目录的 todo.json 里，改名不再需要「先改库、再改
// 文件」两处同步：目录搬走了，里面那份 todo.json 跟着走，关联天然不变。
//
// 磁盘操作都是 best-effort：文件锁、权限、目标已存在这类瞬时错误不该
// 把用户的改名回滚掉 —— 名字变了、文件还在，就够了。

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { logger } from '../logger';
import { TaskDirectoryStore } from './task-directories';
import { mergeTaskSnapshot, type TaskFileState, type TaskMetaStore } from './task-meta';

/** Rename a task's per-task directory + rewrite the attachment file paths
 *  that lived under the old dir so they point at the new dir. All file ops
 *  are best-effort: any failure is logged + swallowed.
 *
 *  Returns whether the on-disk rename succeeded — useful for tests. The path
 *  rewrite always runs (the attachments now live in the new dir). */
export function renameTaskDir(opts: {
  todosDir: string;
  todoId: string;
  oldTitle: string;
  newTitle: string;
  taskDirectories?: TaskDirectoryStore;
  /** 任务元数据存储（v36 起附件记录住在 todo.json 里）。 */
  taskMeta: TaskMetaStore;
}): { dirRenamed: boolean; pathsUpdated: number } {
  const { todoId, newTitle } = opts;
  const taskDirectories =
    opts.taskDirectories ?? new TaskDirectoryStore(opts.todosDir, opts.taskMeta);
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
  taskMeta: TaskMetaStore,
  todoId: string,
  oldDir: string,
  newDir: string,
): number {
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

/** Write a snapshot of a task's metadata to {taskDir}/todo.json. Best-effort.
 *
 *  v36 起 todo.json 还装着任务子数据（链接 / 附件 / 进展时间线）——
 *  写快照时**不能**把它们冲掉。 */
export function writeTodoJson(
  taskDir: string,
  todo: Partial<TaskFileState> & Record<string, unknown>,
): void {
  try {
    mkdirSync(taskDir, { recursive: true });
    mergeTaskSnapshot(taskDir, todo as Record<string, unknown>);
  } catch (err) {
    logger.warn(`writeTodoJson(${taskDir}) failed: ${(err as Error).message}`);
  }
}
