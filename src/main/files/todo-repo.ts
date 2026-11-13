// TodoRepo —— 领域仓储的稳定门面。
//
// 任务数据住在任务目录的 todo.json 里（见 files/task-meta.ts），实现是
// 文件化的 TaskRepo（见 files/task-repo.ts）。本文件保留旧名字与旧构造
// 签名，让既有调用方（IPC / AI 工具 / SDK / 通知）不必大改。
//
// 为什么不直接删掉这个类：它是 30+ 处调用的类型锚点。改名要动一大片
// 与「数据搬到文件」无关的代码；门面在这里把差异隔开。
//
// 2.0 起本文件不再与 SQLite 有任何关系 —— 之前的版本住在 db/ 目录下，
// 那是数据库 schema 的位置，数据搬到文件后目录就空了。

import { TaskRepo, type TaskRepoDeps } from './task-repo';
import type { TaskMetaStore } from './task-meta';

export interface TodoRepoOptions extends TaskRepoDeps {}

export class TodoRepo extends TaskRepo {
  /**
   * @param onTagsAttached 标签目录同步钩子（可选）。
   * @param deps  其余依赖（存储 / 进展时间线）。
   */
  constructor(
    onTagsAttached?: (names: readonly string[]) => void,
    deps?: { store: TaskMetaStore; progressLog?: TaskRepoDeps['progressLog'] },
  ) {
    if (!deps?.store) {
      throw new Error('TodoRepo 需要一个 TaskMetaStore —— 任务数据住在任务目录里');
    }
    super({ store: deps.store, progressLog: deps.progressLog, onTagsAttached });
  }
}
