// 任务仓储 —— 任务数据的唯一入口。
//
// v37 起任务不再住在 SQLite 的 `todos` 表里。一条任务 = 一个任务目录 +
// 一份 todo.json（见 files/task-meta.ts）。这个类提供领域操作：增删改查、
// 软删除与恢复、归档、统计、搜索。
//
// 关联数据也跟着任务走：
//   - 标签关联住在 todo.json 的 tags 数组（以前是 `tags` 表）
//   - 链接 / 附件 / 进展时间线住在同一份文件里（v36 起）
//   - 绘图列表由目录扫描得出（文件即真相）
//
// 搜索不再有 FTS5 索引：命中靠内存里的标题 / 标签 / 元数据索引，正文片段
// 在查询时回文件里读（见 files/task-search.ts）。

import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { newId } from '../ids';
import { validateTaskMetadata } from '../../shared/task-metadata';
import type {
  Priority,
  ProgressLogEntry,
  SearchHit,
  Todo,
  TodoCreate,
  TodoFilter,
  TodoKind,
  TodoPatch,
  TodoStats,
  TodoStatus,
  ULID,
} from '../../shared/todo-types';
import {
  MemoryProgressLog,
  type ProgressLogStorage,
  type TaskMeta,
  type TaskMetaStore,
} from './task-meta';
import { TaskSearch } from './task-search';
import { drawingFileId } from '../../shared/drawing-file-ref';

/** 仓储依赖。 */
export interface TaskRepoDeps {
  /** 任务状态存储（todo.json 的读写 + 目录索引）。 */
  store: TaskMetaStore;
  /** 进展时间线。生产环境用文件版；没注入时用内存兜底。 */
  progressLog?: ProgressLogStorage;
  /**
   * 标签关联写入后触发：把新用到的名字折进标签目录（或唤醒已停用的名字）。
   * 失败不影响这次写入 —— 只是目录晚一点才同步。
   */
  onTagsAttached?: (names: readonly string[]) => void;
}

/** todo.json 里的状态 → 领域对象。 */
function metaToTodo(meta: TaskMeta, drawingIds: ULID[]): Todo {
  return {
    ...(meta.kind === 'group' ? { kind: meta.kind } : {}),
    metadata: validateTaskMetadata(meta.metadata ?? {}),
    id: meta.id,
    title: meta.title,
    status: meta.status,
    priority: meta.priority,
    dueAt: meta.dueAt,
    bodyPath: 'progress.md',
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    doneAt: meta.doneAt,
    cancelledAt: meta.cancelledAt,
    tags: [...meta.tags],
    attachmentIds: meta.attachments.map((item) => item.id),
    drawingIds,
    parentId: meta.parentId,
    archivedAt: meta.archivedAt,
    deletedAt: meta.deletedAt,
    progress: meta.progress,
    plannedFor: meta.plannedFor,
    selectedDocTab: meta.selectedDocTab,
  };
}

export class TaskRepo {
  private readonly store: TaskMetaStore;
  private readonly progressLog: ProgressLogStorage;
  private readonly searcher: TaskSearch;

  protected readonly deps: TaskRepoDeps;

  constructor(deps: TaskRepoDeps) {
    this.deps = deps;
    this.store = deps.store;
    this.progressLog = deps.progressLog ?? new MemoryProgressLog(newId);
    this.searcher = new TaskSearch(this.store);
  }

  // ----- 查询 -----

  list(filter: TodoFilter = {}): Todo[] {
    const hasFieldFilter =
      Boolean(filter.status?.length) ||
      Boolean(filter.priority?.length) ||
      filter.dueBefore != null ||
      filter.dueAfter != null;
    const term = filter.search?.trim().toLowerCase() ?? '';

    const rows = this.store.all().filter((meta) => {
      // 状态 / 优先级 / 截止日期的筛选只对「任务」生效 —— 分组没有这些概念。
      if (hasFieldFilter && meta.kind === 'group') return false;
      if (filter.status?.length && !filter.status.includes(meta.status)) return false;
      if (filter.priority?.length && !filter.priority.includes(meta.priority)) return false;
      if (filter.dueBefore != null) {
        if (meta.dueAt === null || meta.dueAt > filter.dueBefore) return false;
      }
      if (filter.dueAfter != null) {
        if (meta.dueAt === null || meta.dueAt < filter.dueAfter) return false;
      }
      if (term) {
        const inTitle = meta.title.toLowerCase().includes(term);
        const inTag = meta.tags.some((tag) => tag.toLowerCase().includes(term));
        if (!inTitle && !inTag) return false;
      }
      // SubTask 筛选：parentId === null = 只看顶层；给字符串 = 该父任务的
      // 直接子任务。不给 = 不管层级。
      if (filter.parentId === null) {
        if (meta.parentId !== null) return false;
      } else if (typeof filter.parentId === 'string') {
        if (meta.parentId !== filter.parentId) return false;
      }
      // 归档口径：archivedOnly 优先（归档视图只要归档的）；否则默认排除归档，
      // includeArchived 才带上。
      if (filter.archivedOnly) {
        if (meta.archivedAt === null) return false;
      } else if (!filter.includeArchived) {
        if (meta.archivedAt !== null) return false;
      } else if (filter.archivedSince !== undefined) {
        if (meta.archivedAt !== null && meta.archivedAt < filter.archivedSince) return false;
      }
      // 删除口径：只有 deletedOnly 能看到已删除的任务，其他视图一律排除 ——
      // 连归档视图也不给看（归档 ≠ 已删除）。
      if (filter.deletedOnly) {
        if (meta.deletedAt === null) return false;
      } else if (meta.deletedAt !== null) {
        return false;
      }
      return true;
    });

    return rows
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((meta) => metaToTodo(meta, this.drawingsFor(meta.id)));
  }

  get(id: ULID): Todo | null {
    const meta = this.store.all().find((item) => item.id === id);
    return meta ? metaToTodo(meta, this.drawingsFor(id)) : null;
  }

  /** 任务的状态元数据（仓储内部与迁移流程用）。 */
  metaOf(id: ULID): TaskMeta | null {
    return this.store.all().find((item) => item.id === id) ?? null;
  }

  // ----- 写入 -----

  create(input: TodoCreate): Todo {
    const id = newId();
    const now = Date.now();
    const kind: TodoKind = input.kind ?? 'task';
    const status: TodoStatus = kind === 'group' ? 'next' : (input.status ?? 'next');
    const priority: Priority = kind === 'group' ? 'low' : (input.priority ?? 'low');
    const dueAt = kind === 'group' ? null : (input.dueAt ?? null);
    const parentId = input.parentId ?? null;
    const plannedFor = kind === 'group' ? null : (input.plannedFor ?? null);
    const metadata = validateTaskMetadata(input.metadata ?? {});

    // 父任务必须存在。不限深度 —— 渲染端和用户想嵌套多深都行。
    if (parentId !== null) {
      const parent = this.metaOf(parentId);
      if (!parent) throw new Error(`parent_not_found: ${parentId}`);
      if (kind === 'group' && parent.kind !== 'group') throw new Error('子分组只能创建在分组下');
    }
    // 同一层级不能有同名分组。
    if (kind === 'group') {
      const duplicate = this.store
        .all()
        .some(
          (meta) =>
            meta.kind === 'group' &&
            meta.parentId === parentId &&
            meta.deletedAt === null &&
            meta.archivedAt === null &&
            meta.title.trim() === input.title.trim(),
        );
      if (duplicate) throw new Error('当前层级已有同名分组');
    }

    const meta: TaskMeta = {
      id,
      kind,
      title: input.title,
      status,
      priority,
      tags: [...(input.tags ?? [])],
      dueAt,
      createdAt: now,
      updatedAt: now,
      doneAt: status === 'done' ? now : null,
      cancelledAt: status === 'cancelled' ? now : null,
      plannedFor,
      progress: 0,
      parentId,
      archivedAt: null,
      deletedAt: null,
      selectedDocTab: null,
      metadata,
      links: [],
      attachments: [],
      progressLog: [],
      documents: [],
    };

    // 目录名 = id 前六位 + 标题 slug。任务目录从这一刻起就存在 ——
    // todo.json 是它的入口文件。
    const dir = join(this.store.todosDirPath(), this.store.preferredDirName(id, input.title));
    this.store.create(dir, meta);

    if (input.tags?.length) this.activateTags(input.tags);
    return metaToTodo(meta, this.drawingsFor(id));
  }

  update(id: ULID, patch: TodoPatch): Todo {
    const current = this.metaOf(id);
    if (!current) throw new Error(`todo_not_found: ${id}`);
    if (
      patch.status !== undefined ||
      patch.priority !== undefined ||
      patch.dueAt !== undefined ||
      patch.progress !== undefined ||
      patch.plannedFor !== undefined
    ) {
      this.requireTracked(id);
    }

    const now = Date.now();
    const next: Partial<TaskMeta> = {};
    if (patch.metadata !== undefined) {
      next.metadata = validateTaskMetadata(patch.metadata);
    }
    if (patch.title !== undefined) next.title = patch.title;
    if (patch.status !== undefined) next.status = patch.status;
    if (patch.priority !== undefined) next.priority = patch.priority;
    if (patch.dueAt !== undefined) next.dueAt = patch.dueAt;
    if (patch.parentId !== undefined) next.parentId = patch.parentId;
    if (patch.archivedAt !== undefined) next.archivedAt = patch.archivedAt;
    if (patch.progress !== undefined) next.progress = patch.progress;
    if (patch.plannedFor !== undefined) next.plannedFor = patch.plannedFor;
    if (patch.tags !== undefined) next.tags = [...patch.tags];

    // 状态迁移的时间戳：完成 / 取消记下发生的那一刻；离开该状态则清空。
    if (patch.status === 'cancelled') {
      next.cancelledAt = current.cancelledAt ?? now;
    } else if (patch.status !== undefined) {
      next.cancelledAt = null;
    }
    if (patch.status === 'done') {
      next.doneAt = current.doneAt ?? now;
    } else if (patch.status !== undefined) {
      next.doneAt = null;
    }

    // 循环防护：把任务移进自己的子孙里会形成环。走一遍父链就能判断 ——
    // 任务量是用户级规模，重挂载是低频操作，同步走完没问题。
    if (patch.parentId !== undefined && patch.parentId !== null && patch.parentId !== id) {
      if (this.isDescendant(patch.parentId, id)) {
        throw new Error('不能将任务移动到它自己的子任务中（会形成循环）');
      }
      if (!this.metaOf(patch.parentId)) throw new Error(`parent_not_found: ${patch.parentId}`);
    }
    if (patch.parentId === id) {
      throw new Error('不能将任务设置为自己的父任务');
    }

    // 进度变了才追加一条时间线（避免无意义的写噪音）。这里不写备注 ——
    // 用户带备注的「录入进展」走 progress.log()。
    const progressChanged =
      patch.progress !== undefined && patch.progress !== current.progress;

    this.store.update(id, (meta) => {
      Object.assign(meta, next);
      meta.updatedAt = now;
    });
    if (progressChanged) {
      this.progressLog.record(id, patch.progress!, null, now);
    }

    if (patch.tags) this.activateTags(patch.tags);
    const meta = this.metaOf(id)!;
    return metaToTodo(meta, this.drawingsFor(id));
  }

  /** 软删除一个任务及其整棵子树。 */
  delete(id: ULID): void {
    const now = Date.now();
    for (const target of this.subtreeIds(id)) {
      this.store.update(target, (meta) => {
        meta.deletedAt = now;
        meta.updatedAt = now;
      });
    }
  }

  /** 恢复一个被软删除的任务及其整棵子树。 */
  restore(id: ULID): void {
    const now = Date.now();
    for (const target of this.subtreeIds(id)) {
      this.store.update(target, (meta) => {
        meta.deletedAt = null;
        meta.updatedAt = now;
      });
    }
  }

  /** 归档完成 / 取消且已超过截止时间的任务。返回归档了几条。 */
  archiveStale(thresholdMs: number): number {
    const now = Date.now();
    let count = 0;
    for (const meta of this.store.all()) {
      if (meta.kind !== 'task') continue;
      if (meta.archivedAt !== null || meta.deletedAt !== null) continue;
      const terminal =
        (meta.status === 'done' && meta.doneAt !== null && meta.doneAt < thresholdMs) ||
        (meta.status === 'cancelled' && meta.cancelledAt !== null && meta.cancelledAt < thresholdMs);
      if (!terminal) continue;
      this.store.update(meta.id, (state) => {
        state.archivedAt = now;
      });
      count += 1;
    }
    return count;
  }

  /** 「今日待办」的数量 —— 给 plan-reminder 用。 */
  countPlannedFor(todayKey: string): number {
    return this.store.all().filter(
      (meta) =>
        meta.kind === 'task' &&
        meta.plannedFor === todayKey &&
        meta.deletedAt === null &&
        meta.archivedAt === null,
    ).length;
  }

  /** 活跃任务总数（未删除、未归档）。 */
  countActive(): number {
    return this.store.all().filter(
      (meta) =>
        meta.kind === 'task' && meta.deletedAt === null && meta.archivedAt === null,
    ).length;
  }

  batchUpdate(ids: ULID[], patch: TodoPatch): Todo[] {
    // 先全部校验再落地 —— 批量操作要么整批生效，要么整批不生效。
    // （旧实现是一条 SQL UPDATE，天然原子；文件化之后要自己保证这一点。）
    for (const id of ids) {
      if (!this.metaOf(id)) throw new Error(`todo_not_found: ${id}`);
      if (
        patch.status !== undefined ||
        patch.priority !== undefined ||
        patch.dueAt !== undefined ||
        patch.progress !== undefined ||
        patch.plannedFor !== undefined
      ) {
        this.requireTracked(id);
      }
    }
    const out: Todo[] = [];
    for (const id of ids) {
      out.push(this.update(id, patch));
    }
    return out;
  }

  // ----- 进展时间线 -----

  /** 记一条进展（百分比 + 可选备注）。 */
  logProgress(
    todoId: ULID,
    percent: number,
    note?: string,
  ): { entry: ProgressLogEntry; todo: Todo } {
    this.requireTracked(todoId);
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    const now = Date.now();
    const normalizedNote = note?.trim() ? note.trim() : null;
    this.store.update(todoId, (meta) => {
      meta.progress = clamped;
      meta.updatedAt = now;
    });
    this.progressLog.record(todoId, clamped, normalizedNote, now);
    // 重新读一次规范条目 —— 合并窗口可能让它落进了一条已存在的记录。
    const canonical = this.progressLog.list(todoId)[0];
    const finalEntry: ProgressLogEntry = canonical
      ? canonical
      : { id: 'unknown', todoId, percent: clamped, note: normalizedNote, createdAt: now };
    return { entry: finalEntry, todo: this.get(todoId)! };
  }

  /** 进展时间线，最新在前。 */
  listProgress(todoId: ULID): ProgressLogEntry[] {
    return this.progressLog.list(todoId);
  }

  /** 改一条进展记录的备注。 */
  updateProgressNote(entryId: string, note: string | null): ProgressLogEntry | null {
    return this.progressLog.updateNote(entryId, note);
  }

  /** 记住任务当前选中的文档 tab。 */
  setSelectedDocTab(todoId: ULID, tabId: string | null): void {
    this.store.update(todoId, (meta) => {
      meta.selectedDocTab = tabId;
    });
  }

  // ----- 搜索 -----

  search(query: string, limit = 50, { includeMetadata = false } = {}): SearchHit[] {
    return this.searcher.query(query, limit, { includeMetadata });
  }

  /** 统计（只算活着的任务）。 */
  stats(windowDays = 7): TodoStats {
    const byStatus: Record<TodoStatus, number> = {
      next: 0,
      doing: 0,
      done: 0,
      cancelled: 0,
      blocked: 0,
    };
    let total = 0;
    const doneLatencies: number[] = [];
    const windowStart = Date.now() - windowDays * 24 * 3600 * 1000;
    let completedRecent = 0;

    for (const meta of this.store.all()) {
      if (meta.kind !== 'task' || meta.deletedAt !== null) continue;
      byStatus[meta.status] += 1;
      total += 1;
      if (meta.status === 'done' && meta.doneAt !== null) {
        doneLatencies.push(meta.doneAt - meta.createdAt);
        if (meta.doneAt >= windowStart) completedRecent += 1;
      }
    }

    const completionRate7d = byStatus.done ? completedRecent / Math.max(byStatus.done, 1) : 0;
    const avgDoneLatencyMs = doneLatencies.length
      ? doneLatencies.reduce((sum, value) => sum + value, 0) / doneLatencies.length
      : 0;

    return { total, byStatus, completionRate7d, avgDoneLatencyMs };
  }

  // ----- 内部 -----

  /** 分组不参与待办跟踪。 */
  private requireTracked(id: ULID): void {
    const meta = this.metaOf(id);
    if (!meta) throw new Error(`todo_not_found: ${id}`);
    if (meta.kind === 'group') throw new Error('分组不参与待办跟踪');
  }

  /** candidate 往上走，能不能走到 target（= candidate 是 target 的后代）。 */
  private isDescendant(candidate: ULID, target: ULID): boolean {
    let cur: string | null = candidate;
    const seen = new Set<string>();
    while (cur !== null) {
      if (cur === target) return true;
      if (seen.has(cur)) return false;
      seen.add(cur);
      cur = this.metaOf(cur)?.parentId ?? null;
    }
    return false;
  }

  /** 一个任务及其全部后代。 */
  private subtreeIds(id: ULID): ULID[] {
    const all = this.store.all();
    const childrenOf = new Map<string | null, ULID[]>();
    for (const meta of all) {
      const list = childrenOf.get(meta.parentId) ?? [];
      list.push(meta.id);
      childrenOf.set(meta.parentId, list);
    }
    const out: ULID[] = [];
    const stack = [id];
    const seen = new Set<ULID>();
    while (stack.length) {
      const current = stack.pop()!;
      if (seen.has(current)) continue;
      seen.add(current);
      out.push(current);
      for (const child of childrenOf.get(current) ?? []) stack.push(child);
    }
    return out;
  }

  /** 任务目录里的绘图文件（文件即真相，没有数据库行）。 */
  private drawingsFor(id: ULID): ULID[] {
    const dir = this.store.dirOf(id);
    if (!dir) return [];
    try {
      return readdirSync(dir, { withFileTypes: true })
        .filter((file) => file.isFile() && !file.name.startsWith('.') && /\.excalidraw$/i.test(file.name))
        .map((file) => drawingFileId(id, file.name));
    } catch {
      return [];
    }
  }

  private activateTags(names: readonly string[]): void {
    if (!names.length || !this.deps?.onTagsAttached) return;
    try {
      this.deps.onTagsAttached(names);
    } catch {
      // 目录同步失败不该让这次写入失败 —— 下次写会再试。
    }
  }

}
