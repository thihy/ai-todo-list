import {
  renameTaskDir as renameTaskDirCore,
  writeTodoJson as writeTodoJsonCore,
} from '@ai-todo/tasks';
import { logger } from '../logger';

export function renameTaskDir(
  opts: Parameters<typeof renameTaskDirCore>[0],
): ReturnType<typeof renameTaskDirCore> {
  return renameTaskDirCore({ ...opts, logger });
}

export function writeTodoJson(
  taskDir: string,
  todo: Parameters<typeof writeTodoJsonCore>[1],
): void {
  writeTodoJsonCore(taskDir, todo, logger);
}
