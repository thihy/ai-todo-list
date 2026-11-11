// 任务元数据文件（{taskDir}/todo.json）的读写。
//
// v36 起 todo.json 不再只是「任务字段的快照」—— 它还装着三组任务子数据：
//
//   links        —— 任务保存的链接（以前是 SQLite 的 todo_links 表）
//   attachments  —— 附件记录（字节仍在 attachments/ 目录里；以前是
//                   inbox_attachments 表）
//   progressLog  —— 进展时间线（以前是 progress_log 表）
//
// 这三组都是**任务数据**：它们跟着任务目录走，任务改名时一起搬走，备份时
// 一起被拷走。任务字段本身暂时还住在 SQLite 的 todos 表里（下一步搬）。
//
// 写文件用「临时文件 + rename」：半截的 JSON 永远不会被读到。

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type {
  InboxAttachment,
  ProgressLogEntry,
  TodoLink,
  ULID,
} from '../../shared/todo-types';
import { PROGRESS_MERGE_WINDOW_MS } from '../../shared/constants';
import { todoJsonPath } from './paths';

/** todo.json 的内容：任务字段快照 + 三组任务子数据。 */
export interface TaskMeta {
  id?: string;
  title?: string;
  status?: string;
  priority?: string;
  tags?: string[];
  dueAt?: number | null;
  createdAt?: number;
  updatedAt?: number;
  doneAt?: number | null;
  plannedFor?: string | null;
  kind?: string;
  metadata?: Record<string, string>;
  links: TodoLink[];
  attachments: InboxAttachment[];
  progressLog: ProgressLogEntry[];
}

function emptyMeta(): TaskMeta {
  return { links: [], attachments: [], progressLog: [] };
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/** 读一个任务的 todo.json。文件不存在 / 坏了 → 空壳（不抛）。 */
export function readTaskMeta(taskDir: string): TaskMeta {
  const path = todoJsonPath(taskDir);
  if (!existsSync(path)) return emptyMeta();
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    const meta = emptyMeta();
    for (const [key, value] of Object.entries(parsed)) {
      if (key === 'links' || key === 'attachments' || key === 'progressLog') continue;
      (meta as unknown as Record<string, unknown>)[key] = value;
    }
    meta.links = asArray<TodoLink>(parsed.links);
    meta.attachments = asArray<InboxAttachment>(parsed.attachments);
    meta.progressLog = asArray<ProgressLogEntry>(parsed.progressLog);
    return meta;
  } catch {
    // 坏文件不该让整个任务打不开 —— 宁可先给一个空壳。
    return emptyMeta();
  }
}

/** 写一个任务的 todo.json（临时文件 + rename，避免半截 JSON）。 */
export function writeTaskMeta(taskDir: string, meta: TaskMeta): void {
  mkdirSync(taskDir, { recursive: true });
  const target = todoJsonPath(taskDir);
  const temp = `${target}.tmp`;
  writeFileSync(temp, JSON.stringify(meta, null, 2), 'utf8');
  renameSync(temp, target);
}

/**
 * 把任务字段快照写进 todo.json，但**保留**三组子数据。
 *
 * 快照是「任务长什么样」，子数据是「任务身上挂着什么」—— 两者独立更新，
 * 不能互相覆盖。
 */
export function mergeTaskSnapshot(
  taskDir: string,
  snapshot: Record<string, unknown>,
): void {
  const meta = readTaskMeta(taskDir);
  const next: TaskMeta = { ...meta, ...(snapshot as Partial<TaskMeta>) };
  next.links = meta.links;
  next.attachments = meta.attachments;
  next.progressLog = meta.progressLog;
  writeTaskMeta(taskDir, next);
}

/**
 * 按任务 id 读写 todo.json 的入口。
 *
 * 子数据（链接 / 附件 / 进展条目）可以被单独按 id 找到 —— 但它们住在
 * 各自的任务目录里，没有全局索引。这里在启动时扫一遍 todos/ 建索引，
 * 之后每次写入同步更新。索引只用来「由 id 反查归属任务」，读数据仍然
 * 走任务目录。
 */
export class TaskMetaStore {
  private linkOwners = new Map<string, ULID>();
  private attachmentOwners = new Map<string, ULID>();
  private progressOwners = new Map<string, ULID>();

  constructor(
    private readonly todosDir: string,
    private readonly resolveTaskDir: (todoId: ULID) => string,
  ) {
    this.reindex();
  }

  /** 扫一遍 todos/ 下所有 todo.json，重建 id → 任务 的索引。 */
  reindex(): void {
    this.linkOwners.clear();
    this.attachmentOwners.clear();
    this.progressOwners.clear();
    let entries: string[] = [];
    try {
      entries = readdirSync(this.todosDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);
    } catch {
      return;
    }
    for (const name of entries) {
      const meta = readTaskMeta(join(this.todosDir, name));
      if (!meta.id) continue;
      this.indexTask(meta.id, meta);
    }
  }

  private indexTask(todoId: ULID, meta: TaskMeta): void {
    for (const link of meta.links) this.linkOwners.set(link.id, todoId);
    for (const attachment of meta.attachments) this.attachmentOwners.set(attachment.id, todoId);
    for (const entry of meta.progressLog) this.progressOwners.set(entry.id, todoId);
  }

  /** 读一个任务的元数据。 */
  read(todoId: ULID): TaskMeta {
    return readTaskMeta(this.resolveTaskDir(todoId));
  }

  /** 读 → 改 → 写。回调可以直接改 meta 的字段。 */
  update(todoId: ULID, mutate: (meta: TaskMeta) => void): TaskMeta {
    const taskDir = this.resolveTaskDir(todoId);
    const meta = readTaskMeta(taskDir);
    mutate(meta);
    writeTaskMeta(taskDir, meta);
    this.indexTask(todoId, meta);
    return meta;
  }

  /** 写任务字段快照（保留三组子数据）。 */
  writeSnapshot(todoId: ULID, snapshot: Record<string, unknown>): void {
    mergeTaskSnapshot(this.resolveTaskDir(todoId), snapshot);
  }

  linkOwner(linkId: string): ULID | null {
    return this.linkOwners.get(linkId) ?? null;
  }

  attachmentOwner(attachmentId: string): ULID | null {
    return this.attachmentOwners.get(attachmentId) ?? null;
  }

  progressOwner(entryId: string): ULID | null {
    return this.progressOwners.get(entryId) ?? null;
  }
}

/** 进展时间线的存储接口 —— 生产环境用文件版，单测可用内存版。 */
export interface ProgressLogStorage {
  /**
   * 记一条进展。60 秒窗口内「备注签名相同」的连续写会合并进同一条
   * （见 mergeProgressEntry）。
   */
  record(todoId: ULID, percent: number, note: string | null, now: number): ProgressLogEntry;
  /** 时间线，最新在前。 */
  list(todoId: ULID): ProgressLogEntry[];
  /** 只改备注；百分比和时间戳保留。找不到条目时返回 null。 */
  updateNote(entryId: string, note: string | null): ProgressLogEntry | null;
}

/** 连续写合并窗口（毫秒）—— 与 shared/constants.ts 保持一致。 */
export { PROGRESS_MERGE_WINDOW_MS } from '../../shared/constants';

/**
 * 合并规则：窗口内最近一条的「备注签名」与本次相同（都是 null，或都是
 * 同一个非空字符串）就改写它的百分比；否则追加一条新的。
 *
 * 备注签名必须完全一致：用户明确写了备注的那一条是「有意为之」，
 * 后面无备注的连续写不该被吞进去。
 */
export function mergeProgressEntry(
  entries: ProgressLogEntry[],
  todoId: ULID,
  percent: number,
  note: string | null,
  now: number,
  newId: () => ULID,
): { entries: ProgressLogEntry[]; entry: ProgressLogEntry } {
  const sorted = [...entries].sort((a, b) => a.createdAt - b.createdAt);
  const latest = sorted.filter((e) => e.createdAt >= now - PROGRESS_MERGE_WINDOW_MS).pop();
  const noteMatches =
    latest !== undefined &&
    ((latest.note === null && note === null) ||
      (latest.note !== null && note !== null && latest.note === note));
  if (latest && noteMatches) {
    const merged: ProgressLogEntry = { ...latest, percent };
    const next = sorted.map((entry) => (entry.id === latest.id ? merged : entry));
    return { entries: next, entry: merged };
  }
  const entry: ProgressLogEntry = { id: newId(), todoId, percent, note, createdAt: now };
  return { entries: [...sorted, entry], entry };
}

/** 文件版的进展时间线 —— 条目住在任务的 todo.json 里。 */
export class FileProgressLog implements ProgressLogStorage {
  constructor(
    private readonly store: TaskMetaStore,
    private readonly newId: () => ULID,
  ) {}

  record(todoId: ULID, percent: number, note: string | null, now: number): ProgressLogEntry {
    let entry!: ProgressLogEntry;
    this.store.update(todoId, (meta) => {
      const merged = mergeProgressEntry(meta.progressLog, todoId, percent, note, now, this.newId);
      meta.progressLog = merged.entries;
      entry = merged.entry;
    });
    return entry;
  }

  list(todoId: ULID): ProgressLogEntry[] {
    return [...this.store.read(todoId).progressLog].sort((a, b) => b.createdAt - a.createdAt);
  }

  updateNote(entryId: string, note: string | null): ProgressLogEntry | null {
    const owner = this.store.progressOwner(entryId);
    if (!owner) return null;
    const trimmed = note?.trim() || null;
    let updated: ProgressLogEntry | null = null;
    this.store.update(owner, (meta) => {
      meta.progressLog = meta.progressLog.map((entry) => {
        if (entry.id !== entryId) return entry;
        updated = { ...entry, note: trimmed };
        return updated;
      });
    });
    return updated;
  }
}

/** 内存版 —— 没有任务目录时（单测、AI 早期路径）的兜底。 */
export class MemoryProgressLog implements ProgressLogStorage {
  private readonly byTask = new Map<ULID, ProgressLogEntry[]>();

  constructor(private readonly newId: () => ULID) {}

  record(todoId: ULID, percent: number, note: string | null, now: number): ProgressLogEntry {
    const merged = mergeProgressEntry(this.byTask.get(todoId) ?? [], todoId, percent, note, now, this.newId);
    this.byTask.set(todoId, merged.entries);
    return merged.entry;
  }

  list(todoId: ULID): ProgressLogEntry[] {
    return [...(this.byTask.get(todoId) ?? [])].sort((a, b) => b.createdAt - a.createdAt);
  }

  updateNote(entryId: string, note: string | null): ProgressLogEntry | null {
    const trimmed = note?.trim() || null;
    for (const [todoId, entries] of this.byTask) {
      const hit = entries.find((entry) => entry.id === entryId);
      if (!hit) continue;
      const updated: ProgressLogEntry = { ...hit, note: trimmed };
      this.byTask.set(
        todoId,
        entries.map((entry) => (entry.id === entryId ? updated : entry)),
      );
      return updated;
    }
    return null;
  }
}
