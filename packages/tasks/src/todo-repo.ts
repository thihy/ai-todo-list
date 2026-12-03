import { TaskRepo, type TaskRepoDeps } from './task-repo.js';
import type { TaskMetaStore } from './task-meta.js';

export interface TodoRepoOptions extends TaskRepoDeps {}

export class TodoRepo extends TaskRepo {
  constructor(
    onTagsAttached?: (names: readonly string[]) => void,
    deps?: {
      store: TaskMetaStore;
      progressLog?: TaskRepoDeps['progressLog'];
      documentFileTypes?: TaskRepoDeps['documentFileTypes'];
      rgPath?: TaskRepoDeps['rgPath'];
    },
  ) {
    if (!deps?.store) {
      throw new Error('TodoRepo 需要一个 TaskMetaStore —— 任务数据住在任务目录里');
    }
    super({
      store: deps.store,
      progressLog: deps.progressLog,
      documentFileTypes: deps.documentFileTypes,
      rgPath: deps.rgPath,
      onTagsAttached,
    });
  }
}
