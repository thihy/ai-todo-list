// 任务状态文件（{taskDir}/todo.json）的读写 —— 任务数据层唯一的真相。
//
// v36 起 todo.json 装着三组任务子数据：links / attachments / progressLog。
// v37 起它还装着**任务自己的全部字段**（id / 标题 / 状态 / 标签 / 时间戳 /
// 父子关系 / 归档与删除标记 / 元数据 / 文档清单）。SQLite 的 `todos` 表和
// `tags` 表就此退休 —— 任务不再是「一行数据库记录」，而是「一个目录 +
// 一份 todo.json」。
//
// 目录关联也从数据库列（todos.storage_dir）搬到了文件本身：每个任务目录
// 里的 todo.json 记着自己的 id，索引就是「扫一遍 todos/ 目录，读每份
// todo.json 的 id」。改名失败时目录保持原名，关联天然不受影响 —— 不可能
// 再出现「数据库指向一个不存在的目录」。
//
// 写文件用「临时文件 + rename」：半截的 JSON 永远不会被读到。

import { randomUUID } from 'node:crypto';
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
  DocumentKind,
  InboxAttachment,
  Priority,
  ProgressLogEntry,
  Todo,
  TodoKind,
  TodoLink,
  TodoStatus,
  ULID,
} from '../../shared/todo-types';
import { PROGRESS_MERGE_WINDOW_MS } from '../../shared/constants';
import { slugify, todoJsonPath, UNTITLED_SLUG } from './paths';

/**
 * 任务在 todo.json 里的**完整状态**。
 *
 * v37 起 todo.json 就是这个任务的状态文件 —— 数据库里的 todos 行
 * 曾经是同一份数据的第二个副本，现在那个副本没了。
 */
export interface TaskFileState {
  id: ULID;
  kind: TodoKind;
  title: string;
  status: TodoStatus;
  priority: Priority;
  tags: string[];
  dueAt: number | null;
  createdAt: number;
  updatedAt: number;
  doneAt: number | null;
  cancelledAt: number | null;
  plannedFor: string | null;
  progress: number;
  parentId: ULID | null;
  archivedAt: number | null;
  deletedAt: number | null;
  selectedDocTab: string | null;
  metadata?: Record<string, string>;
}

/**
 * 一份文档的稳定身份。
 *
 * 文档的**文件名会变**（用户改名），但它的身份不该跟着变 —— 选中的
 * tab、Git 历史、版本记录都指着同一个文档。所以每个文档有一个 UUID，
 * 记在 todo.json 里；改名只改 fileName，id 不动。
 *
 * 用户在应用外手工新建的文件（直接往任务目录里丢一个 .md）在启动或
 * 手工刷新时被收编：拿一个新的 UUID 记进 todo.json。
 */
export interface TaskDocumentRef {
  /** 稳定身份 —— 跨改名不变。 */
  id: string;
  /** 任务目录下的确切文件名。 */
  fileName: string;
  kind: DocumentKind;
}

/** todo.json 的内容：任务字段 + 三组子数据 + 文档清单。 */
export interface TaskMeta extends TaskFileState {
  links: TodoLink[];
  attachments: InboxAttachment[];
  progressLog: ProgressLogEntry[];
  documents: TaskDocumentRef[];
}

/** 把仓库层的任务对象转成 todo.json 的状态形状。 */
export function toFileState(todo: Todo): TaskFileState {
  return {
    id: todo.id,
    kind: todo.kind ?? 'task',
    title: todo.title,
    status: todo.status,
    priority: todo.priority,
    tags: [...(todo.tags ?? [])],
    dueAt: todo.dueAt ?? null,
    createdAt: todo.createdAt,
    updatedAt: todo.updatedAt,
    doneAt: todo.doneAt ?? null,
    cancelledAt: todo.cancelledAt ?? null,
    plannedFor: todo.plannedFor ?? null,
    progress: todo.progress ?? 0,
    parentId: todo.parentId ?? null,
    archivedAt: todo.archivedAt ?? null,
    deletedAt: todo.deletedAt ?? null,
    selectedDocTab: todo.selectedDocTab ?? null,
    ...(todo.metadata ? { metadata: todo.metadata } : {}),
  };
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function numOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function strOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

const STATUSES: readonly TodoStatus[] = ['next', 'doing', 'done', 'cancelled', 'blocked'];
const PRIORITIES: readonly Priority[] = ['very-low', 'low', 'medium', 'high', 'very-high'];

/**
 * 读一份 todo.json，缺字段就补默认值。
 *
 * 旧版写出来的 todo.json 只有一部分字段（v36 的快照只有任务字段，没有
 * 文档清单），所以这里必须**容错**：缺什么补什么，绝不因为一个字段
 * 缺失就让整个任务打不开。
 */
export function readTaskMeta(taskDir: string): TaskMeta {
  const path = todoJsonPath(taskDir);
  const now = Date.now();
  const base: TaskMeta = {
    id: '',
    kind: 'task',
    title: '',
    status: 'next',
    priority: 'low',
    tags: [],
    dueAt: null,
    createdAt: now,
    updatedAt: now,
    doneAt: null,
    cancelledAt: null,
    plannedFor: null,
    progress: 0,
    parentId: null,
    archivedAt: null,
    deletedAt: null,
    selectedDocTab: null,
    links: [],
    attachments: [],
    progressLog: [],
    documents: [],
  };
  if (!existsSync(path)) return base;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  } catch {
    // 坏文件不该让整个任务打不开 —— 宁可先给一个空壳。
    return base;
  }
  if (!parsed || typeof parsed !== 'object') return base;

  const meta: TaskMeta = {
    ...base,
    id: typeof parsed.id === 'string' ? parsed.id : base.id,
    kind: parsed.kind === 'group' ? 'group' : 'task',
    title: typeof parsed.title === 'string' ? parsed.title : base.title,
    status: STATUSES.includes(parsed.status as TodoStatus)
      ? (parsed.status as TodoStatus)
      : base.status,
    priority: PRIORITIES.includes(parsed.priority as Priority)
      ? (parsed.priority as Priority)
      : base.priority,
    tags: asArray<string>(parsed.tags).filter((tag) => typeof tag === 'string'),
    dueAt: numOrNull(parsed.dueAt),
    createdAt: num(parsed.createdAt, now),
    updatedAt: num(parsed.updatedAt, now),
    doneAt: numOrNull(parsed.doneAt),
    cancelledAt: numOrNull(parsed.cancelledAt),
    plannedFor: strOrNull(parsed.plannedFor),
    progress: num(parsed.progress, 0),
    parentId: strOrNull(parsed.parentId),
    archivedAt: numOrNull(parsed.archivedAt),
    deletedAt: numOrNull(parsed.deletedAt),
    selectedDocTab: strOrNull(parsed.selectedDocTab),
    links: asArray<TodoLink>(parsed.links),
    attachments: asArray<InboxAttachment>(parsed.attachments),
    progressLog: asArray<ProgressLogEntry>(parsed.progressLog),
    documents: asArray<TaskDocumentRef>(parsed.documents).filter(
      (doc): doc is TaskDocumentRef =>
        Boolean(doc) && typeof doc.id === 'string' && typeof doc.fileName === 'string',
    ),
  };
  if (parsed.metadata && typeof parsed.metadata === 'object' && !Array.isArray(parsed.metadata)) {
    const metadata: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed.metadata as Record<string, unknown>)) {
      if (typeof value === 'string') metadata[key] = value;
    }
    meta.metadata = metadata;
  }
  return meta;
}

/**
 * 把任务字段快照写进 todo.json，但**保留**子数据。
 *
 * 快照是「任务长什么样」，子数据是「任务身上挂着什么」—— 两者独立更新，
 * 不能互相覆盖。
 */
export function mergeTaskSnapshot(
  taskDir: string,
  snapshot: Record<string, unknown>,
): void {
  const meta = readTaskMeta(taskDir);
  writeTaskMeta(taskDir, { ...meta, ...(snapshot as Partial<TaskMeta>) });
}

/** 写一份 todo.json（临时文件 + rename，避免半截 JSON）。 */
export function writeTaskMeta(taskDir: string, meta: TaskMeta): void {
  mkdirSync(taskDir, { recursive: true });
  const target = todoJsonPath(taskDir);
  const temp = `${target}.tmp`;
  writeFileSync(temp, JSON.stringify(meta, null, 2), 'utf8');
  renameSync(temp, target);
}

/**
 * 按任务 id 读写 todo.json 的入口。
 *
 * 这份索引只回答两个问题：
 *   - 这个 id 的任务目录在哪？（目录改名不影响 —— 索引跟着文件走）
 *   - 某个链接 / 附件 / 进展条目属于哪个任务？
 *
 * 索引不落盘 —— 启动时扫一遍 todos/ 目录重建，之后每次写入增量更新。
 */
export class TaskMetaStore {
  /** id → 任务目录。 */
  private readonly dirById = new Map<ULID, string>();
  /** id → 已缓存的状态（避免每次读都打盘）。 */
  private readonly cache = new Map<ULID, TaskMeta>();
  private linkOwners = new Map<string, ULID>();
  private attachmentOwners = new Map<string, ULID>();
  private progressOwners = new Map<string, ULID>();

  constructor(private readonly todosDir: string) {
    this.reindex();
  }

  /** 扫一遍 todos/ 下所有 todo.json，重建索引。 */
  reindex(): void {
    this.dirById.clear();
    this.cache.clear();
    this.linkOwners.clear();
    this.attachmentOwners.clear();
    this.progressOwners.clear();
    for (const name of this.listTaskDirs()) {
      const dir = join(this.todosDir, name);
      const meta = readTaskMeta(dir);
      if (!meta.id) continue;
      this.dirById.set(meta.id, dir);
      this.cache.set(meta.id, meta);
      this.indexTask(meta.id, meta);
    }
  }

  /** todos/ 下的任务目录名（跳过非目录与临时文件）。 */
  private listTaskDirs(): string[] {
    try {
      return readdirSync(this.todosDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
        .map((entry) => entry.name);
    } catch {
      return [];
    }
  }

  private indexTask(todoId: ULID, meta: TaskMeta): void {
    for (const link of meta.links) this.linkOwners.set(link.id, todoId);
    for (const attachment of meta.attachments) this.attachmentOwners.set(attachment.id, todoId);
    for (const entry of meta.progressLog) this.progressOwners.set(entry.id, todoId);
  }

  /** todos/ 根目录。 */
  todosDirPath(): string {
    return this.todosDir;
  }

  /** 这个任务的目录在哪。找不到返回 null。 */
  dirOf(todoId: ULID): string | null {
    return this.dirById.get(todoId) ?? null;
  }

  /** 任务目录的绝对路径。找不到就抛 —— 调用方拿不到目录就没法干活。 */
  requireDir(todoId: ULID): string {
    const dir = this.dirOf(todoId);
    if (!dir) throw new Error(`task_not_found: ${todoId}`);
    return dir;
  }

  /** 已知的所有任务 id。 */
  ids(): ULID[] {
    return [...this.dirById.keys()];
  }

  /** 全部任务的状态（缓存副本）。 */
  all(): TaskMeta[] {
    return [...this.cache.values()];
  }

  /** 读一个任务的元数据。 */
  read(todoId: ULID): TaskMeta {
    const cached = this.cache.get(todoId);
    if (cached) return cached;
    const dir = this.requireDir(todoId);
    const meta = readTaskMeta(dir);
    this.cache.set(todoId, meta);
    this.indexTask(todoId, meta);
    return meta;
  }

  /** 读 → 改 → 写。回调可以直接改 meta 的字段。 */
  update(todoId: ULID, mutate: (meta: TaskMeta) => void): TaskMeta {
    const dir = this.requireDir(todoId);
    const meta = readTaskMeta(dir);
    mutate(meta);
    writeTaskMeta(dir, meta);
    this.cache.set(todoId, meta);
    this.indexTask(todoId, meta);
    return meta;
  }

  /** 新建一个任务目录 + 它的 todo.json。 */
  create(dir: string, meta: TaskMeta): TaskMeta {
    writeTaskMeta(dir, meta);
    this.dirById.set(meta.id, dir);
    this.cache.set(meta.id, meta);
    this.indexTask(meta.id, meta);
    return meta;
  }

  /** 忘掉一个任务（目录被删掉时）。 */
  forget(todoId: ULID): void {
    this.dirById.delete(todoId);
    this.cache.delete(todoId);
  }

  /**
   * 重新读盘 —— 用户在应用外改了文件（手工新建文档、改了标题）之后调用。
   *
   * 收编手工新建的文档：目录里多出来的 .md / .excalidraw 会被分配一个
   * 新的 UUID 记进 todo.json；已经消失的文件从清单里摘掉。
   */
  refresh(todoId: ULID, files?: { fileName: string; kind: DocumentKind }[]): TaskMeta {
    const dir = this.requireDir(todoId);
    const meta = readTaskMeta(dir);
    if (files) this.syncDocuments(meta, files);
    writeTaskMeta(dir, meta);
    this.cache.set(todoId, meta);
    this.indexTask(todoId, meta);
    return meta;
  }

  /**
   * 让文档清单跟上磁盘实况。
   *
   * 已登记的文件保留原 UUID（改名不换身份）；新文件拿新 UUID；消失的
   * 文件从清单里去掉。返回是否有变化。
   */
  syncDocuments(
    meta: TaskMeta,
    files: { fileName: string; kind: DocumentKind }[],
  ): boolean {
    const known = new Map(meta.documents.map((doc) => [doc.fileName, doc]));
    const next: TaskDocumentRef[] = [];
    for (const file of files) {
      const existing = known.get(file.fileName);
      next.push(
        existing
          ? { id: existing.id, fileName: existing.fileName, kind: existing.kind }
          : { id: randomUUID(), fileName: file.fileName, kind: file.kind },
      );
    }
    const changed =
      next.length !== meta.documents.length ||
      next.some((doc, index) => {
        const old = meta.documents[index];
        return !old || old.id !== doc.id || old.fileName !== doc.fileName;
      });
    meta.documents = next;
    return changed;
  }

  /** 文档的稳定身份 → 文件名。 */
  documentIdOf(todoId: ULID, fileName: string): string | null {
    const meta = this.read(todoId);
    return meta.documents.find((doc) => doc.fileName === fileName)?.id ?? null;
  }

  /** 文件名 → 稳定身份（找不到就现造一个并记下来）。 */
  ensureDocumentId(todoId: ULID, fileName: string, kind: DocumentKind): string {
    const existing = this.documentIdOf(todoId, fileName);
    if (existing) return existing;
    const id = randomUUID();
    this.update(todoId, (meta) => {
      if (!meta.documents.some((doc) => doc.fileName === fileName)) {
        meta.documents.push({ id, fileName, kind });
      }
    });
    return id;
  }

  /**
   * 改任务目录名（best-effort）。
   *
   * 目录名是 `{id 前六位}-{标题 slug}`。目标目录已存在 → 放弃改名，保留
   * 原目录（任务照常能用 —— 关联在文件里，不在目录名里）。
   *
   * 返回是否真的搬了目录。
   */
  renameDir(todoId: ULID, newTitle: string): { oldDir: string; newDir: string; dirRenamed: boolean } {
    const oldDir = this.requireDir(todoId);
    // 改名**不做**撞名后缀：目标目录已经存在就放弃改名，保留原目录。
    // （新建任务才需要后缀避让 —— 见 preferredDirName。）
    const newDir = join(this.todosDir, this.dirNameFor(todoId, newTitle));
    if (oldDir === newDir) return { oldDir, newDir, dirRenamed: false };
    if (existsSync(newDir)) return { oldDir, newDir, dirRenamed: false };
    try {
      renameSync(oldDir, newDir);
    } catch {
      return { oldDir, newDir, dirRenamed: false };
    }
    this.dirById.set(todoId, newDir);
    // 附件记录里存的是绝对路径 —— 目录搬了，路径得跟着改。
    // 改写交给调用方（rename-hooks）：那里要把「改了几条」报给调用者。
    const meta = readTaskMeta(newDir);
    this.cache.set(todoId, meta);
    return { oldDir, newDir, dirRenamed: true };
  }

  /** 目录名：任务 id 前六位 + 标题 slug（不加撞名后缀）。 */
  dirNameFor(todoId: ULID, title: string): string {
    return `${todoId.slice(0, 6)}-${slugify(title || UNTITLED_SLUG)}`;
  }

  /** 目录名：任务 id 前六位 + 标题 slug。撞名时加数字后缀。 */
  preferredDirName(todoId: ULID, title: string): string {
    const base = this.dirNameFor(todoId, title);
    let candidate = base;
    let n = 1;
    while (existsSync(join(this.todosDir, candidate))) {
      const owner = this.ownerOfDir(candidate);
      if (owner === todoId) break;
      n += 1;
      candidate = `${base}-${n}`;
    }
    return candidate;
  }

  private ownerOfDir(dirName: string): ULID | null {
    for (const [id, dir] of this.dirById) {
      if (dir === join(this.todosDir, dirName)) return id;
    }
    return null;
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
        const next = { ...entry, note: trimmed };
        updated = next;
        // 必须把新条目写回数组。以前这里返回的是旧 entry —— 返回值看起来
        // 正确（IPC 把 updated 传给 renderer，界面上立刻显示新备注），但
        // todo.json 里存的还是旧备注，重新打开任务就没了，用户看到的就是
        // 「进展描述录入不成功」。
        return next;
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
      const updated = { ...hit, note: trimmed };
      this.byTask.set(
        todoId,
        entries.map((entry) => (entry.id === entryId ? updated : entry)),
      );
      return updated;
    }
    return null;
  }
}
