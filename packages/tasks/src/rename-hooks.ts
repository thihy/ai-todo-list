import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { TaskDirectoryStore } from './task-directories.js';
import {
  mergeTaskSnapshot,
  type TaskFileState,
  type TaskMetaStore,
} from './task-meta.js';

export interface TaskRenameLogger {
  warn(message: string): void;
}

export function renameTaskDir(opts: {
  todosDir: string;
  todoId: string;
  oldTitle: string;
  newTitle: string;
  taskDirectories?: TaskDirectoryStore;
  taskMeta: TaskMetaStore;
  logger?: TaskRenameLogger;
}): { dirRenamed: boolean; pathsUpdated: number } {
  const { todoId, newTitle } = opts;
  const taskDirectories =
    opts.taskDirectories ?? new TaskDirectoryStore(opts.todosDir, opts.taskMeta);
  const move = taskDirectories.rename(todoId, newTitle);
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
  const oldPrefix =
    join(oldDir, 'attachments') + (oldDir.includes('\\') ? '\\' : '/');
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

export function writeTodoJson(
  taskDir: string,
  todo: Partial<TaskFileState> & Record<string, unknown>,
  logger?: TaskRenameLogger,
): void {
  try {
    mkdirSync(taskDir, { recursive: true });
    mergeTaskSnapshot(taskDir, todo as Record<string, unknown>);
  } catch (error) {
    logger?.warn(`writeTodoJson(${taskDir}) failed: ${(error as Error).message}`);
  }
}
