// 单测里搭一套「文件版」任务存储：TaskMetaStore + 目录解析。
//
// v36 起任务子数据（链接 / 附件 / 进展时间线）住在任务目录的 todo.json 里，
// 测试要自己造一个 TaskMetaStore 才能驱动 LinkStore / InboxStore。

import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { TaskDirectoryStore } from '../../../src/main/files/task-directories';
import { TaskMetaStore } from '../../../src/main/files/task-meta';

export function createTaskMeta(
  db: Database.Database,
  todosDir: string,
): { taskMeta: TaskMetaStore; resolveTaskDir: (id: string) => string } {
  const directories = new TaskDirectoryStore(db, todosDir);
  const resolveTaskDir = (id: string): string => directories.resolve(id);
  return { taskMeta: new TaskMetaStore(todosDir, resolveTaskDir), resolveTaskDir };
}

/** 把任务的目录造出来（不建目录时用）。 */
export function taskDirOf(todosDir: string, title: string, id: string): string {
  return join(todosDir, `${id.slice(0, 6)}-${title}`);
}
