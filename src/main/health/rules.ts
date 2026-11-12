// QUALITY-01 — task health rules.
//
// Deterministic, AI-free. Each rule scans a slice of the task list and
// produces 0+ `HealthIssue` rows. The renderer / settings pane is
// responsible for showing them; AI explanation / suggested fixes
// are deliberately out of scope here (that's AI-01 or a later task).
//
// v37 起任务数据住在任务目录的 todo.json 里（以前是 SQLite 的 todos 表），
// 所以规则直接读任务列表，不再发 SQL。

import type { TodoStatus, Priority } from '../../shared/todo-types';

/** Local-date helper for `planned_for` (stored as `YYYY-MM-DD`). */
function localToday(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Severity tiers. Used by the UI to sort + colour. */
export type HealthSeverity = 'info' | 'warn' | 'blocker';

/** A single observation. The `kind` is a stable id so the renderer
 *  can group / suppress / act-on per kind (e.g. a future "snooze
 *  this rule for 7 days" toggle). */
export interface HealthIssue {
  /** Stable id for the rule that produced this issue. */
  kind:
    | 'long_doing_no_progress'
    | 'overdue'
    | 'blocked_no_reason'
    | 'parent_done_child_open'
    | 'progress_status_conflict'
    | 'today_overload';
  /** Severity for UI ordering. */
  severity: HealthSeverity;
  /** Todo ids implicated. The renderer can deep-link to each. */
  todoIds: string[];
  /** Human-readable Chinese explanation (no PII, no absolute paths). */
  message: string;
  /** Optional rule-specific payload — e.g. for `today_overload` this
   *  carries the count + threshold so the UI can show "已超载 5 个
   *  (阈值 10)". */
  data?: Record<string, number | string>;
}

export interface HealthRuleOptions {
  /** `now` for deterministic tests. */
  now?: Date;
  /** Threshold for `long_doing_no_progress`: a `doing` task whose
   *  `updated_at` is older than this is flagged. Default 7 days. */
  longDoingMs?: number;
  /** Threshold for `today_overload`: more than N tasks planned for
   *  today triggers the rule. Default 10. */
  todayOverloadThreshold?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** 一条任务的健康检查视角。 */
export interface HealthTaskView {
  id: string;
  title: string;
  status: TodoStatus;
  priority: Priority;
  kind: 'task' | 'group';
  dueAt: number | null;
  updatedAt: number;
  createdAt: number;
  doneAt: number | null;
  progress: number;
  parentId: string | null;
  plannedFor: string | null;
  archivedAt: number | null;
  deletedAt: number | null;
  /** 正文长度 —— 「阻塞但没说明原因」这条规则要看它。 */
  bodyLength: number;
}

export function runHealthRules(
  tasks: readonly HealthTaskView[],
  opts: HealthRuleOptions = {},
): HealthIssue[] {
  const now = opts.now ?? new Date();
  const longDoingMs = opts.longDoingMs ?? 7 * DAY_MS;
  const todayOverloadThreshold = opts.todayOverloadThreshold ?? 10;
  const nowMs = now.getTime();
  const today = localToday(now);
  const issues: HealthIssue[] = [];

  const live = tasks.filter((task) => task.deletedAt === null);

  // ---- 1. 长期 doing 无进展 -------------------------------------------
  {
    const rows = live.filter(
      (task) => task.status === 'doing' && task.updatedAt < nowMs - longDoingMs,
    );
    if (rows.length > 0) {
      issues.push({
        kind: 'long_doing_no_progress',
        severity: 'warn',
        todoIds: rows.map((r) => r.id),
        message: `${rows.length} 个「进行中」任务超过 7 天没有进展。`,
        data: { count: rows.length, days: 7 },
      });
    }
  }

  // ---- 2. 已过期 -------------------------------------------------------
  {
    const todayMs = Math.floor(
      new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime(),
    );
    const rows = live.filter(
      (task) =>
        task.dueAt !== null &&
        task.dueAt < todayMs &&
        (task.status === 'next' || task.status === 'doing' || task.status === 'blocked'),
    );
    if (rows.length > 0) {
      issues.push({
        kind: 'overdue',
        severity: 'warn',
        todoIds: rows.map((r) => r.id),
        message: `${rows.length} 个未完成任务已过截止日期。`,
        data: { count: rows.length },
      });
    }
  }

  // ---- 3. blocked 无说明 -----------------------------------------------
  {
    const rows = live.filter(
      (task) => task.status === 'blocked' && task.bodyLength < 10,
    );
    if (rows.length > 0) {
      issues.push({
        kind: 'blocked_no_reason',
        severity: 'info',
        todoIds: rows.map((r) => r.id),
        message: `${rows.length} 个「阻塞」任务没有说明原因。`,
        data: { count: rows.length },
      });
    }
  }

  // ---- 4. 父任务完成但子任务未完成 -------------------------------------
  {
    const openChildren = new Map<string, number>();
    for (const child of live) {
      if (child.kind !== 'task') continue;
      if (child.status === 'done' || child.status === 'cancelled') continue;
      if (!child.parentId) continue;
      openChildren.set(child.parentId, (openChildren.get(child.parentId) ?? 0) + 1);
    }
    const parents = live.filter(
      (task) => task.status === 'done' && (openChildren.get(task.id) ?? 0) > 0,
    );
    if (parents.length > 0) {
      const totalOpen = parents.reduce(
        (sum, task) => sum + (openChildren.get(task.id) ?? 0),
        0,
      );
      issues.push({
        kind: 'parent_done_child_open',
        severity: 'blocker',
        todoIds: parents.map((r) => r.id),
        message: `${parents.length} 个「已完成」任务的 ${totalOpen} 个子任务仍未完成。`,
        data: { parentCount: parents.length, childCount: totalOpen },
      });
    }
  }

  // ---- 5. progress / status 矛盾 ---------------------------------------
  {
    const rows = live.filter(
      (task) =>
        (task.status === 'done' && task.progress < 100) ||
        (task.status !== 'done' && task.status !== 'cancelled' && task.progress >= 100),
    );
    if (rows.length > 0) {
      issues.push({
        kind: 'progress_status_conflict',
        severity: 'warn',
        todoIds: rows.map((r) => r.id),
        message: `${rows.length} 个任务的进度与状态不一致（如「已完成」但 progress < 100，或 progress = 100 但状态不是已完成）。`,
        data: { count: rows.length },
      });
    }
  }

  // ---- 6. Today 超载 ---------------------------------------------------
  {
    const count = live.filter((task) => task.plannedFor === today).length;
    if (count > todayOverloadThreshold) {
      issues.push({
        kind: 'today_overload',
        severity: 'info',
        todoIds: [],
        message: `今日待办排了 ${count} 个任务（阈值 ${todayOverloadThreshold}），考虑分批或重新规划。`,
        data: { count, threshold: todayOverloadThreshold },
      });
    }
  }

  // ---- severity / kind ordering ---------------------------------------
  // Deterministic order so the UI doesn't shuffle between calls.
  const severityOrder: Record<HealthSeverity, number> = {
    blocker: 0,
    warn: 1,
    info: 2,
  };
  issues.sort((a, b) => {
    const sa = severityOrder[a.severity];
    const sb = severityOrder[b.severity];
    if (sa !== sb) return sa - sb;
    return a.kind.localeCompare(b.kind);
  });

  return issues;
}

/** Re-exported for the renderer-side TypeScript types. */
export type { TodoStatus, Priority };
