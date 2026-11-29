// 单测里搭一套「文件版」任务存储：TaskMetaStore + TaskRepo。
//
// v37 起任务数据住在任务目录的 todo.json 里（以前是 SQLite 的 todos 表），
// 所以测试要自己造一个 todos 目录 + TaskMetaStore 才能驱动仓储。

import { join } from 'node:path';
import { TodoRepo } from '../../../packages/desktop/app/main/files/todo-repo';
import { TaskMetaStore } from '../../../packages/desktop/app/main/files/task-meta';

export interface TaskRepoFixture {
  repo: TodoRepo;
  taskMeta: TaskMetaStore;
  todosDir: string;
  resolveTaskDir: (id: string) => string;
}

/**
 * 造一套文件版任务仓储。
 *
 * @param todosDir 任务目录的根。测试一般用临时目录下的 'todos'。
 */
export function createTaskRepo(
  todosDir: string,
  onTagsAttached?: (names: readonly string[]) => void,
): TaskRepoFixture {
  const taskMeta = new TaskMetaStore(todosDir);
  const resolveTaskDir = (id: string): string => taskMeta.requireDir(id as never);
  const repo = new TodoRepo(onTagsAttached, { store: taskMeta });
  return { repo, taskMeta, todosDir, resolveTaskDir };
}

/** 把任务的目录造出来（不建目录时用）。 */
export function taskDirOf(todosDir: string, title: string, id: string): string {
  return join(todosDir, `${id.slice(0, 6)}-${title}`);
}
