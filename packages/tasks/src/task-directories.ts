import { mkdirSync } from 'node:fs';
import type { ULID } from '@ai-todo/contracts';
import type { TaskMetaStore } from './task-meta.js';

export class TaskDirectoryStore {
  constructor(
    private readonly todosDir: string,
    private readonly store: TaskMetaStore,
  ) {}

  resolve(todoId: ULID): string {
    const dir = this.store.dirOf(todoId);
    if (!dir) throw new Error(`todo_not_found: ${todoId}`);
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  rename(
    todoId: ULID,
    newTitle: string,
  ): { oldDir: string; newDir: string; dirRenamed: boolean } {
    return this.store.renameDir(todoId, newTitle);
  }

  todosDirPath(): string {
    return this.todosDir;
  }
}
