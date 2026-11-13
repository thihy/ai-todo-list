import { mkdirSync } from 'node:fs';
import type { ULID } from '../../shared/todo-types';
import type { TaskMetaStore } from './task-meta';

/**
 * 任务 → 目录的解析。
 *
 * v37 起关联不再存在数据库列里 —— **关联就住在文件里**：每个任务目录
 * 里的 todo.json 记着自己的 id。于是「任务 id → 目录」是一次目录扫描
 * （见 TaskMetaStore.reindex），而不是一条 SQL 查询。
 *
 * 这样做的好处是：目录改名（改标题时）不会让关联失效 —— 关联跟着文件
 * 走，而不是跟着目录名走。
 */
export class TaskDirectoryStore {
  constructor(
    private readonly todosDir: string,
    /** 任务状态存储 —— v37 起它是关联的权威来源。 */
    private readonly store: TaskMetaStore,
  ) {}

  /** Resolve the associated directory. */
  resolve(todoId: ULID): string {
    const dir = this.store.dirOf(todoId);
    if (!dir) throw new Error(`todo_not_found: ${todoId}`);
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  /** Best-effort rename. The association lives in todo.json, so it survives
   *  a directory move untouched. On failure callers keep using the original
   *  directory. */
  rename(todoId: ULID, newTitle: string): { oldDir: string; newDir: string; dirRenamed: boolean } {
    return this.store.renameDir(todoId, newTitle);
  }

  /** 任务目录的根。 */
  todosDirPath(): string {
    return this.todosDir;
  }
}
