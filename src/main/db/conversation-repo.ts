import type Database from 'better-sqlite3';
import { newId } from './schema';

/** AI 助手侧边栏的「对话列表」默认每页 10 条 —— 初次打开下拉只看到最近 10 条，
 *  用户点「显示更多」再向后翻一页。 */
export const DEFAULT_CONVERSATION_LIST_LIMIT = 10;
/** 安全上限：渲染端即使传来 limit=999，main 也只给 50 条。
 *  防止单次查询撑爆 IPC / 渲染端内存。 */
export const MAX_CONVERSATION_LIST_LIMIT = 50;

export interface ConversationListOpts {
  includeArchived?: boolean;
  /** 每页条数；缺省 {@link DEFAULT_CONVERSATION_LIST_LIMIT}，超过
   *  {@link MAX_CONVERSATION_LIST_LIMIT} 时夹到上限。 */
  limit?: number;
  /** 从第几条开始；缺省 0。 */
  offset?: number;
}

export interface Conversation {
  automationId?: string | null;
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  archived: boolean;

  permissionPreset: string | null;
}

interface Row {
  automation_id: string | null;
  id: string;
  title: string;
  created_at: number;
  updated_at: number;
  archived: number;
  permission_preset: string | null;
}

function rowToConversation(r: Row): Conversation {
  return {
    automationId: r.automation_id ?? null,
    id: r.id,
    title: r.title,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    archived: r.archived === 1,
    permissionPreset: r.permission_preset ?? null,
  };
}

/** 把渲染端传入的 limit 夹到合法区间。负数 / NaN / 0 一律回退到默认。 */
function clampLimit(raw: number | undefined): number {
  if (!Number.isFinite(raw) || (raw as number) <= 0) return DEFAULT_CONVERSATION_LIST_LIMIT;
  return Math.min(Math.floor(raw as number), MAX_CONVERSATION_LIST_LIMIT);
}

/**
 * 取任务标题 —— v37 起任务住在文件里，不再查 `todos` 表。
 * 由调用方注入（拿不到就返回 null）。
 */
export type TaskTitleLookup = (todoId: string) => string | null;

export class ConversationRepo {
  constructor(
    private readonly db: Database.Database,
    private readonly taskTitle?: TaskTitleLookup,
  ) {}

  /** Backfill only explicit run references; never infer ownership from titles. */
  associateAutomation(id: string, automationId: string): void {
    this.db.prepare('UPDATE conversations SET automation_id = ? WHERE id = ? AND automation_id IS NULL').run(automationId, id);
  }

  /** 命中行数；{@link ConversationListOpts.includeArchived} 与 `list()` 一致。 */
  count(includeArchived = false): number {
    const sql = includeArchived
      ? 'SELECT COUNT(*) as c FROM conversations'
      : 'SELECT COUNT(*) as c FROM conversations WHERE archived = 0';
    const row = this.db.prepare(sql).get() as { c: number };
    return row.c;
  }

  /** 按 `updated_at DESC` 取一页对话。{@link ConversationListOpts.includeArchived}
   *  默认 false（侧边栏隐藏归档）。limit/offset 均做了夹紧。 */
  list(opts: ConversationListOpts = {}): Conversation[] {
    const includeArchived = opts.includeArchived === true;
    const limit = clampLimit(opts.limit);
    const offset = Number.isFinite(opts.offset) && (opts.offset as number) >= 0
      ? Math.floor(opts.offset as number)
      : 0;
    const sql = includeArchived
      ? 'SELECT id, title, created_at, updated_at, archived, permission_preset, automation_id FROM conversations ORDER BY updated_at DESC LIMIT ? OFFSET ?'
      : 'SELECT id, title, created_at, updated_at, archived, permission_preset, automation_id FROM conversations WHERE archived = 0 ORDER BY updated_at DESC LIMIT ? OFFSET ?';
    const rows = this.db.prepare(sql).all(limit, offset) as Row[];
    return rows.map(rowToConversation);
  }

  get(id: string): Conversation | undefined {
    const row = this.db
      .prepare('SELECT id, title, created_at, updated_at, archived, permission_preset, automation_id FROM conversations WHERE id = ?')
      .get(id) as Row | undefined;
    return row ? rowToConversation(row) : undefined;
  }

  /**
   * Create a new conversation row. Default title is "新对话" with the current
   * timestamp suffix so two consecutive creates don't look identical in the
   * sidebar before the user renames either. The caller can pass an explicit
   * title to skip the default.
   */
  create(opts?: { title?: string; automationId?: string; todoId?: string }): Conversation {
    const id = newId();
    const now = Date.now();
    const title = opts?.title ?? `新对话 ${new Date(now).toLocaleString('zh-CN', { hour12: false })}`;
    this.db
      .prepare(
        'INSERT INTO conversations(id, title, created_at, updated_at, archived, automation_id, todo_id) VALUES (?, ?, ?, ?, 0, ?, ?)',
      )
      .run(id, title, now, now, opts?.automationId ?? null, opts?.todoId ?? null);
    return { id, title, createdAt: now, updatedAt: now, archived: false, permissionPreset: null, automationId: opts?.automationId ?? null };
  }

  forTodo(todoId: string): Conversation {
    return this.db.transaction(() => {
      // 任务标题来自文件层（v37 起 todos 表退休）。拿不到标题就按 id 兜底 ——
      // 对话本身照常建立，用户在侧边栏看到标题后可以改名。
      const title = this.taskTitle?.(todoId) ?? todoId;
      const existing = this.db.prepare('SELECT id FROM conversations WHERE todo_id = ?').get(todoId) as { id: string } | undefined;
      if (!existing) return this.create({ title, todoId });
      const conversation = this.get(existing.id)!;
      if (!conversation.archived) return conversation;
      this.unarchive(existing.id);
      return this.get(existing.id)!;
    }).immediate();
  }

  rename(id: string, title: string): boolean {
    const trimmed = title.trim();
    if (!trimmed) throw new Error('conversation title cannot be empty');
    const res = this.db
      .prepare(
        'UPDATE conversations SET title = ?, updated_at = ? WHERE id = ? AND archived = 0',
      )
      .run(trimmed, Date.now(), id);
    return res.changes > 0;
  }

  /** Restore an actual transcript identity; never replace an existing user row. */
  restoreFromHistory(input: { id: string; title: string; createdAt: number }): boolean {
    if (!input.id || !input.title.trim() || !Number.isFinite(input.createdAt) || input.createdAt < 0) throw new Error('Invalid historical conversation metadata');
    return this.db.prepare('INSERT OR IGNORE INTO conversations(id, title, created_at, updated_at, archived) VALUES (?, ?, ?, ?, 0)')
      .run(input.id, input.title.trim(), Math.trunc(input.createdAt), Math.trunc(input.createdAt)).changes > 0;
  }

  /** Bump updated_at — called when a new turn lands on this conversation. */
  touch(id: string): void {
    this.db
      .prepare('UPDATE conversations SET updated_at = ? WHERE id = ?')
      .run(Date.now(), id);
  }

  setPermissionPreset(id: string, preset: string | null): boolean {
    const res = this.db
      .prepare('UPDATE conversations SET permission_preset = ? WHERE id = ?')
      .run(preset, id);
    return res.changes > 0;
  }

  archive(id: string): boolean {
    const res = this.db
      .prepare('UPDATE conversations SET archived = 1, updated_at = ? WHERE id = ? AND archived = 0')
      .run(Date.now(), id);
    return res.changes > 0;
  }

  unarchive(id: string): boolean {
    const res = this.db
      .prepare('UPDATE conversations SET archived = 0, updated_at = ? WHERE id = ? AND archived = 1')
      .run(Date.now(), id);
    return res.changes > 0;
  }

  delete(id: string): boolean {
    const res = this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
    return res.changes > 0;
  }

  /**
   * Hard delete many DB rows in one statement. Empty array / unknown ids
   * are no-ops. Returns the number of rows actually removed (always ≤
   * `ids.length`). Does NOT touch the on-disk JSONL — caller is responsible.
   */
  deleteMany(ids: string[]): number {
    if (!Array.isArray(ids) || ids.length === 0) return 0;
    // 占位符动态拼装 —— 仍然走 prepare + 参数绑定，不走字符串拼接值
    // （值是 ?，不是直接拼 id，避免任何注入风险）。
    const placeholders = ids.map(() => '?').join(',');
    const res = this.db
      .prepare(`DELETE FROM conversations WHERE id IN (${placeholders})`)
      .run(...ids);
    return res.changes;
  }

  /**
   * Cap enforcement: when the active (unarchived) count exceeds `maxCount`,
   * hard-delete the oldest rows by `updated_at ASC` until we're back under
   * the cap. `maxCount <= 0` means "unlimited" → no-op. Archived rows are
   * never swept — they're "kept but hidden" by the user. Returns the list
   * of swept conversation ids so callers can also clean per-conv side
   * effects (composer inbox files, etc). The on-disk JSONL of swept rows
   * is still left as a ghost — the renderer accepts this trade-off to
   * keep `ai.conversation.create` free of a runtime-boot dependency.
   */
  sweep(maxCount: number): string[] {
    if (!Number.isFinite(maxCount) || maxCount <= 0) return [];
    const { c: current } = this.db.prepare('SELECT COUNT(*) AS c FROM conversations WHERE archived = 0 AND todo_id IS NULL').get() as { c: number };
    if (current <= maxCount) return [];
    const overflow = current - maxCount;
    const selectIds = this.db
      .prepare<[number]>(
        `SELECT id FROM conversations
         WHERE archived = 0 AND todo_id IS NULL
         ORDER BY updated_at ASC
         LIMIT ?`,
      )
      .all(overflow) as Array<{ id: string }>;
    const ids = selectIds.map((r) => r.id);
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(',');
    this.db
      .prepare(`DELETE FROM conversations WHERE id IN (${placeholders})`)
      .run(...ids);
    return ids;
  }
}
