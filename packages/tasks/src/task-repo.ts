import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import ulidPkg from 'ulid';
import {
  validateTaskMetadata,
  type DocumentFileType,
  type Priority,
  type ProgressLogEntry,
  type SearchHit,
  type SearchFilters,
  type TaskSearchResult,
  type Todo,
  type TodoCreate,
  type TodoFilter,
  type TodoKind,
  type TodoPatch,
  type TodoStats,
  type TodoStatus,
  type ULID,
} from '@ai-todo/contracts';
import {
  MemoryProgressLog,
  type ProgressLogStorage,
  type TaskMeta,
  type TaskMetaStore,
} from './task-meta.js';
import { TaskSearch } from './task-search.js';

const { ulid } = ulidPkg;
const DISPLAY_ORDER_GAP = 1_000_000;

export interface TaskRepoDeps {
  store: TaskMetaStore;
  progressLog?: ProgressLogStorage;
  documentFileTypes?: () => readonly DocumentFileType[];
  onTagsAttached?: (names: readonly string[]) => void;
  rgPath?: string;
  newId?: () => ULID;
}

function metaToTodo(
  meta: TaskMeta,
  documentCounts: Readonly<Record<string, number>>,
  includeWorkEvents = false,
): Todo {
  return {
    ...(meta.workSession ? { workSession: meta.workSession } : {}),
    ...(includeWorkEvents && meta.workEvents?.length
      ? { workEvents: meta.workEvents }
      : {}),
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
    documentCounts,
    parentId: meta.parentId,
    displayOrder: meta.displayOrder,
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
  private readonly newId: () => ULID;

  protected readonly deps: TaskRepoDeps;

  constructor(deps: TaskRepoDeps) {
    this.deps = deps;
    this.store = deps.store;
    this.newId = deps.newId ?? ulid;
    this.progressLog = deps.progressLog ?? new MemoryProgressLog(this.newId);
    this.searcher = new TaskSearch(this.store, { rgPath: deps.rgPath });
  }

  list(filter: TodoFilter = {}): Todo[] {
    const hasFieldFilter =
      Boolean(filter.status?.length) ||
      Boolean(filter.priority?.length) ||
      filter.dueBefore != null ||
      filter.dueAfter != null;
    const term = filter.search?.trim().toLowerCase() ?? '';

    const rows = this.store.all().filter((meta) => {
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
      if (filter.parentId === null) {
        if (meta.parentId !== null) return false;
      } else if (typeof filter.parentId === 'string') {
        if (meta.parentId !== filter.parentId) return false;
      }
      if (filter.archivedOnly) {
        if (meta.archivedAt === null) return false;
      } else if (!filter.includeArchived) {
        if (meta.archivedAt !== null) return false;
      } else if (filter.archivedSince !== undefined) {
        if (meta.archivedAt !== null && meta.archivedAt < filter.archivedSince) return false;
      }
      if (filter.deletedOnly) {
        if (meta.deletedAt === null) return false;
      } else if (meta.deletedAt !== null) {
        return false;
      }
      return true;
    });

    return rows
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((meta) => metaToTodo(meta, this.documentCountsFor(meta.id)));
  }

  get(id: ULID): Todo | null {
    const meta = this.store.all().find((item) => item.id === id);
    return meta ? metaToTodo(meta, this.documentCountsFor(id), true) : null;
  }

  metaOf(id: ULID): TaskMeta | null {
    return this.store.all().find((item) => item.id === id) ?? null;
  }

  create(input: TodoCreate): Todo {
    const id = this.newId();
    const now = Date.now();
    const kind: TodoKind = input.kind ?? 'task';
    const status: TodoStatus = kind === 'group' ? 'next' : (input.status ?? 'next');
    const priority: Priority = kind === 'group' ? 'low' : (input.priority ?? 'low');
    const dueAt = kind === 'group' ? null : (input.dueAt ?? null);
    const parentId = input.parentId ?? null;
    const plannedFor = kind === 'group' ? null : (input.plannedFor ?? null);
    const metadata = validateTaskMetadata(input.metadata ?? {});
    const displayOrder = this.nextDisplayOrder(parentId);

    if (parentId !== null) {
      const parent = this.metaOf(parentId);
      if (!parent) throw new Error(`parent_not_found: ${parentId}`);
      if (kind === 'group' && parent.kind !== 'group') {
        throw new Error('子分组只能创建在分组下');
      }
    }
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
      displayOrder,
      archivedAt: null,
      deletedAt: null,
      selectedDocTab: null,
      metadata,
      links: [],
      attachments: [],
      progressLog: [],
      documents: [],
    };

    const dir = join(
      this.store.todosDirPath(),
      this.store.preferredDirName(id, input.title),
    );
    this.store.create(dir, meta);
    if (input.tags?.length) this.activateTags(input.tags);
    return metaToTodo(meta, this.documentCountsFor(id));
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
    const parentChanged =
      patch.parentId !== undefined && patch.parentId !== current.parentId;
    if (parentChanged) {
      this.validateMoveTarget(current, patch.parentId ?? null);
      next.parentId = patch.parentId ?? null;
      next.displayOrder = this.nextDisplayOrder(patch.parentId ?? null);
    }
    if (patch.metadata !== undefined) {
      next.metadata = validateTaskMetadata(patch.metadata);
    }
    if (patch.title !== undefined) next.title = patch.title;
    if (patch.status !== undefined) next.status = patch.status;
    if (patch.priority !== undefined) next.priority = patch.priority;
    if (patch.dueAt !== undefined) next.dueAt = patch.dueAt;
    if (patch.archivedAt !== undefined) next.archivedAt = patch.archivedAt;
    if (patch.progress !== undefined) next.progress = patch.progress;
    if (patch.plannedFor !== undefined) next.plannedFor = patch.plannedFor;
    if (patch.tags !== undefined) next.tags = [...patch.tags];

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
    if (parentChanged && meta.kind !== 'group') {
      this.progressLog.record(
        id,
        meta.progress,
        this.moveActivityNote(current.parentId, meta.parentId, null),
        now,
      );
    }
    return metaToTodo(meta, this.documentCountsFor(id));
  }

  /** Move a task under a parent and place it before `beforeId`. Omitting
   *  `beforeId` appends it. Sparse order values are kept wherever possible;
   *  only an exhausted gap triggers a local rebalance of that parent group. */
  move(id: ULID, parentId: ULID | null, beforeId: ULID | null = null): Todo {
    const current = this.metaOf(id);
    if (!current) throw new Error(`todo_not_found: ${id}`);
    this.validateMoveTarget(current, parentId);

    if (beforeId === id) return metaToTodo(current, this.documentCountsFor(id));
    if (beforeId !== null) {
      const before = this.metaOf(beforeId);
      if (!before || before.deletedAt !== null || before.parentId !== parentId) {
        throw new Error(`before_todo_not_found: ${beforeId}`);
      }
    }

    const siblings = this.store
      .all()
      .filter((meta) => meta.parentId === parentId && meta.id !== id)
      .sort(this.compareByDisplayOrder);
    const insertAt = beforeId === null
      ? siblings.length
      : siblings.findIndex((meta) => meta.id === beforeId);
    if (insertAt < 0) throw new Error(`before_todo_not_found: ${beforeId}`);

    const ordered = [
      ...siblings.slice(0, insertAt),
      current,
      ...siblings.slice(insertAt),
    ];
    const previousOrder = insertAt > 0 ? siblings[insertAt - 1]!.displayOrder : null;
    const nextOrder = insertAt < siblings.length ? siblings[insertAt]!.displayOrder : null;
    const displayOrder = this.displayOrderBetween(previousOrder, nextOrder);
    const now = Date.now();

    if (displayOrder === null) {
      ordered.forEach((meta, index) => {
        this.store.update(meta.id, (state) => {
          state.parentId = parentId;
          state.displayOrder = index * DISPLAY_ORDER_GAP;
          if (state.id === id) state.updatedAt = now;
        });
      });
    } else {
      this.store.update(id, (state) => {
        state.parentId = parentId;
        state.displayOrder = displayOrder;
        state.updatedAt = now;
      });
    }
    if (current.kind !== 'group') {
      this.progressLog.record(
        id,
        current.progress,
        this.moveActivityNote(current.parentId, parentId, beforeId),
        now,
      );
    }
    return metaToTodo(this.metaOf(id)!, this.documentCountsFor(id));
  }

  delete(id: ULID): void {
    const now = Date.now();
    for (const target of this.subtreeIds(id)) {
      this.store.update(target, (meta) => {
        meta.deletedAt = now;
        meta.updatedAt = now;
      });
    }
  }

  restore(id: ULID): void {
    const now = Date.now();
    for (const target of this.subtreeIds(id)) {
      this.store.update(target, (meta) => {
        meta.deletedAt = null;
        meta.updatedAt = now;
      });
    }
  }

  archiveStale(thresholdMs: number): number {
    const now = Date.now();
    let count = 0;
    for (const meta of this.store.all()) {
      if (meta.kind !== 'task') continue;
      if (meta.archivedAt !== null || meta.deletedAt !== null) continue;
      const terminal =
        (meta.status === 'done' && meta.doneAt !== null && meta.doneAt < thresholdMs) ||
        (meta.status === 'cancelled' &&
          meta.cancelledAt !== null &&
          meta.cancelledAt < thresholdMs);
      if (!terminal) continue;
      this.store.update(meta.id, (state) => {
        state.archivedAt = now;
      });
      count += 1;
    }
    return count;
  }

  countPlannedFor(todayKey: string): number {
    return this.store.all().filter(
      (meta) =>
        meta.kind === 'task' &&
        meta.plannedFor === todayKey &&
        meta.deletedAt === null &&
        meta.archivedAt === null,
    ).length;
  }

  countActive(): number {
    return this.store
      .all()
      .filter(
        (meta) =>
          meta.kind === 'task' &&
          meta.deletedAt === null &&
          meta.archivedAt === null,
      ).length;
  }

  batchUpdate(ids: ULID[], patch: TodoPatch): Todo[] {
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
    return ids.map((id) => this.update(id, patch));
  }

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
    const canonical = this.progressLog.list(todoId)[0];
    const finalEntry: ProgressLogEntry = canonical
      ? canonical
      : {
          id: 'unknown',
          todoId,
          percent: clamped,
          note: normalizedNote,
          createdAt: now,
        };
    return { entry: finalEntry, todo: this.get(todoId)! };
  }

  listProgress(todoId: ULID): ProgressLogEntry[] {
    return this.progressLog.list(todoId);
  }

  updateProgressNote(entryId: string, note: string | null): ProgressLogEntry | null {
    return this.progressLog.updateNote(entryId, note);
  }

  setSelectedDocTab(todoId: ULID, tabId: string | null): void {
    this.store.update(todoId, (meta) => {
      meta.selectedDocTab = tabId;
    });
  }

  search(query: string, limit = 50, { includeMetadata = false } = {}): SearchHit[] {
    return this.searcher.query(query, limit, { includeMetadata });
  }

  searchDetailed(
    query: string,
    limit = 50,
    options: { includeMetadata?: boolean; filters?: SearchFilters } = {},
  ): Promise<TaskSearchResult> {
    return this.searcher.search(query, limit, options);
  }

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

    return {
      total,
      byStatus,
      completionRate7d: byStatus.done
        ? completedRecent / Math.max(byStatus.done, 1)
        : 0,
      avgDoneLatencyMs: doneLatencies.length
        ? doneLatencies.reduce((sum, value) => sum + value, 0) / doneLatencies.length
        : 0,
    };
  }

  private requireTracked(id: ULID): void {
    const meta = this.metaOf(id);
    if (!meta) throw new Error(`todo_not_found: ${id}`);
    if (meta.kind === 'group') throw new Error('分组不参与待办跟踪');
  }

  private validateMoveTarget(current: TaskMeta, parentId: ULID | null): void {
    if (parentId === current.id) throw new Error('不能将任务设置为自己的父任务');
    if (parentId === null) {
      this.assertUniqueGroupTitle(current, null);
      return;
    }

    const parent = this.metaOf(parentId);
    if (!parent || parent.deletedAt !== null) {
      throw new Error(`parent_not_found: ${parentId}`);
    }
    if (this.isDescendant(parentId, current.id)) {
      throw new Error('不能将任务移动到它自己的子任务中（会形成循环）');
    }
    if (current.kind === 'group' && parent.kind !== 'group') {
      throw new Error('子分组只能移动到分组下');
    }
    this.assertUniqueGroupTitle(current, parentId);
  }

  private assertUniqueGroupTitle(current: TaskMeta, parentId: ULID | null): void {
    if (current.kind !== 'group' || current.parentId === parentId) return;
    const duplicate = this.store.all().some(
      (meta) =>
        meta.id !== current.id &&
        meta.kind === 'group' &&
        meta.parentId === parentId &&
        meta.deletedAt === null &&
        meta.archivedAt === null &&
        meta.title.trim() === current.title.trim(),
    );
    if (duplicate) throw new Error('当前层级已有同名分组');
  }

  private nextDisplayOrder(parentId: ULID | null): number {
    const orders = this.store
      .all()
      .filter((meta) => meta.parentId === parentId)
      .map((meta) => meta.displayOrder);
    if (!orders.length) return 0;
    const candidate = Math.max(...orders) + DISPLAY_ORDER_GAP;
    if (Number.isSafeInteger(candidate)) return candidate;
    return this.rebalanceSiblingOrders(parentId) + DISPLAY_ORDER_GAP;
  }

  private displayOrderBetween(previous: number | null, next: number | null): number | null {
    if (previous === null && next === null) return 0;
    if (previous === null) {
      const candidate = next! - DISPLAY_ORDER_GAP;
      return Number.isSafeInteger(candidate) ? candidate : null;
    }
    if (next === null) {
      const candidate = previous + DISPLAY_ORDER_GAP;
      return Number.isSafeInteger(candidate) ? candidate : null;
    }
    const candidate = previous + (next - previous) / 2;
    return Number.isFinite(candidate) && candidate > previous && candidate < next
      ? candidate
      : null;
  }

  private moveActivityNote(
    previousParentId: ULID | null,
    parentId: ULID | null,
    beforeId: ULID | null,
  ): string {
    const placement = beforeId
      ? `，位于${this.activityTitle(beforeId)}之前`
      : '';
    if (previousParentId !== parentId) {
      return parentId === null
        ? `移动到根级${placement}`
        : `移动到${this.activityTitle(parentId)}下${placement}`;
    }
    if (beforeId !== null) return `调整到${this.activityTitle(beforeId)}之前`;
    return parentId === null
      ? '调整到根级末尾'
      : `调整到${this.activityTitle(parentId)}下末尾`;
  }

  private activityTitle(id: ULID): string {
    const title = this.metaOf(id)?.title.trim();
    return title ? `「${title}」` : '「(无标题)」';
  }

  private rebalanceSiblingOrders(parentId: ULID | null): number {
    const siblings = this.store
      .all()
      .filter((meta) => meta.parentId === parentId)
      .sort(this.compareByDisplayOrder);
    for (const [index, meta] of siblings.entries()) {
      this.store.update(meta.id, (state) => {
        state.displayOrder = index * DISPLAY_ORDER_GAP;
      });
    }
    return Math.max(0, siblings.length - 1) * DISPLAY_ORDER_GAP;
  }

  private readonly compareByDisplayOrder = (a: TaskMeta, b: TaskMeta): number =>
    a.displayOrder - b.displayOrder ||
    a.createdAt - b.createdAt ||
    a.id.localeCompare(b.id);

  private isDescendant(candidate: ULID, target: ULID): boolean {
    let current: string | null = candidate;
    const seen = new Set<string>();
    while (current !== null) {
      if (current === target) return true;
      if (seen.has(current)) return false;
      seen.add(current);
      current = this.metaOf(current)?.parentId ?? null;
    }
    return false;
  }

  private subtreeIds(id: ULID): ULID[] {
    const all = this.store.all();
    const childrenOf = new Map<string | null, ULID[]>();
    for (const meta of all) {
      const list = childrenOf.get(meta.parentId) ?? [];
      list.push(meta.id);
      childrenOf.set(meta.parentId, list);
    }
    const output: ULID[] = [];
    const stack = [id];
    const seen = new Set<ULID>();
    while (stack.length) {
      const current = stack.pop()!;
      if (seen.has(current)) continue;
      seen.add(current);
      output.push(current);
      for (const child of childrenOf.get(current) ?? []) stack.push(child);
    }
    return output;
  }

  private documentCountsFor(id: ULID): Record<string, number> {
    const dir = this.store.dirOf(id);
    if (!dir) return {};
    const fileTypes = this.deps.documentFileTypes?.() ?? [];
    const counts: Record<string, number> = {};
    try {
      for (const file of readdirSync(dir, { withFileTypes: true })) {
        if (!file.isFile() || file.name.startsWith('.')) continue;
        const lower = file.name.toLowerCase();
        const kind = fileTypes.find(fileType =>
          fileType.fileExtensions.some(extension => lower.endsWith(extension)),
        )?.kind;
        if (!kind) continue;
        counts[kind] = (counts[kind] ?? 0) + 1;
      }
      return counts;
    } catch {
      return {};
    }
  }

  private activateTags(names: readonly string[]): void {
    if (!names.length || !this.deps.onTagsAttached) return;
    try {
      this.deps.onTagsAttached(names);
    } catch {
      // Catalog synchronization is retried by the next task write.
    }
  }
}
