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
import {
  PROGRESS_MERGE_WINDOW_MS,
  WORK_ACTIVITY_LABELS,
  WORK_SEGMENT_MS,
  type DocumentKind,
  type InboxAttachment,
  type Priority,
  type ProgressLogEntry,
  type TaskWorkEvent,
  type TaskWorkSession,
  type Todo,
  type TodoKind,
  type TodoLink,
  type TodoStatus,
  type ULID,
} from '@ai-todo/contracts';
import { slugify, todoJsonPath, UNTITLED_SLUG } from './task-paths.js';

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
  displayOrder: number;
  archivedAt: number | null;
  deletedAt: number | null;
  selectedDocTab: string | null;
  metadata?: Record<string, string>;
}

export interface TaskDocumentRef {
  id: string;
  fileName: string;
  kind: DocumentKind;
}

export interface TaskMeta extends TaskFileState {
  workSession?: TaskWorkSession;
  workEvents?: TaskWorkEvent[];
  links: TodoLink[];
  attachments: InboxAttachment[];
  progressLog: ProgressLogEntry[];
  documents: TaskDocumentRef[];
}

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
    displayOrder: todo.displayOrder ?? 0,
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
const PRIORITIES: readonly Priority[] = [
  'very-low',
  'low',
  'medium',
  'high',
  'very-high',
];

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
    displayOrder: 0,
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
    displayOrder: num(parsed.displayOrder, 0),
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
  const session = parsed.workSession as TaskWorkSession | undefined;
  if (
    session &&
    Number.isFinite(session.elapsedMs) &&
    session.elapsedMs >= 0 &&
    session.elapsedMs <= WORK_SEGMENT_MS &&
    (session.startedAt === null || Number.isFinite(session.startedAt))
  ) {
    meta.workSession = session;
  }
  const workEvents = asArray<TaskWorkEvent>(parsed.workEvents).filter(
    (event) =>
      event &&
      Object.hasOwn(WORK_ACTIVITY_LABELS, event.action) &&
      Number.isFinite(event.at) &&
      typeof event.title === 'string',
  );
  if (workEvents.length) meta.workEvents = workEvents;
  if (
    parsed.metadata &&
    typeof parsed.metadata === 'object' &&
    !Array.isArray(parsed.metadata)
  ) {
    const metadata: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed.metadata as Record<string, unknown>)) {
      if (typeof value === 'string') metadata[key] = value;
    }
    meta.metadata = metadata;
  }
  return meta;
}

export function mergeTaskSnapshot(
  taskDir: string,
  snapshot: Record<string, unknown>,
): void {
  const meta = readTaskMeta(taskDir);
  writeTaskMeta(taskDir, { ...meta, ...(snapshot as Partial<TaskMeta>) });
}

export function writeTaskMeta(taskDir: string, meta: TaskMeta): void {
  mkdirSync(taskDir, { recursive: true });
  const target = todoJsonPath(taskDir);
  const temp = `${target}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, JSON.stringify(meta, null, 2), 'utf8');
    // Windows can briefly hold the destination open while antivirus, search
    // indexing, or a previous file observer finishes. Retry instead of
    // surfacing an EPERM to the user.
    let lastError: unknown;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        renameSync(temp, target);
        lastError = undefined;
        break;
      } catch (error) {
        lastError = error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (attempt + 1));
      }
    }
    if (lastError) throw lastError;
  } finally {
    try { renameSync(temp, temp); } catch { /* keep the failed temp for diagnostics */ }
  }
}

export class TaskMetaStore {
  private readonly dirById = new Map<ULID, string>();
  private readonly cache = new Map<ULID, TaskMeta>();
  private linkOwners = new Map<string, ULID>();
  private attachmentOwners = new Map<string, ULID>();
  private progressOwners = new Map<string, ULID>();

  constructor(private readonly todosDir: string) {
    this.reindex();
  }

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
    for (const attachment of meta.attachments) {
      this.attachmentOwners.set(attachment.id, todoId);
    }
    for (const entry of meta.progressLog) this.progressOwners.set(entry.id, todoId);
  }

  todosDirPath(): string {
    return this.todosDir;
  }

  dirOf(todoId: ULID): string | null {
    return this.dirById.get(todoId) ?? null;
  }

  requireDir(todoId: ULID): string {
    const dir = this.dirOf(todoId);
    if (!dir) throw new Error(`task_not_found: ${todoId}`);
    return dir;
  }

  ids(): ULID[] {
    return [...this.dirById.keys()];
  }

  all(): TaskMeta[] {
    return [...this.cache.values()];
  }

  read(todoId: ULID): TaskMeta {
    const cached = this.cache.get(todoId);
    if (cached) return cached;
    const dir = this.requireDir(todoId);
    const meta = readTaskMeta(dir);
    this.cache.set(todoId, meta);
    this.indexTask(todoId, meta);
    return meta;
  }

  update(todoId: ULID, mutate: (meta: TaskMeta) => void): TaskMeta {
    const dir = this.requireDir(todoId);
    const meta = readTaskMeta(dir);
    mutate(meta);
    writeTaskMeta(dir, meta);
    this.cache.set(todoId, meta);
    this.indexTask(todoId, meta);
    return meta;
  }

  create(dir: string, meta: TaskMeta): TaskMeta {
    writeTaskMeta(dir, meta);
    this.dirById.set(meta.id, dir);
    this.cache.set(meta.id, meta);
    this.indexTask(meta.id, meta);
    return meta;
  }

  forget(todoId: ULID): void {
    this.dirById.delete(todoId);
    this.cache.delete(todoId);
  }

  refresh(
    todoId: ULID,
    files?: { fileName: string; kind: DocumentKind }[],
  ): TaskMeta {
    const dir = this.requireDir(todoId);
    const meta = readTaskMeta(dir);
    if (files) this.syncDocuments(meta, files);
    writeTaskMeta(dir, meta);
    this.cache.set(todoId, meta);
    this.indexTask(todoId, meta);
    return meta;
  }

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

  documentIdOf(todoId: ULID, fileName: string): string | null {
    const meta = this.read(todoId);
    return meta.documents.find((doc) => doc.fileName === fileName)?.id ?? null;
  }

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

  renameDir(
    todoId: ULID,
    newTitle: string,
  ): { oldDir: string; newDir: string; dirRenamed: boolean } {
    const oldDir = this.requireDir(todoId);
    const newDir = join(this.todosDir, this.dirNameFor(todoId, newTitle));
    if (oldDir === newDir) return { oldDir, newDir, dirRenamed: false };
    if (existsSync(newDir)) return { oldDir, newDir, dirRenamed: false };
    try {
      renameSync(oldDir, newDir);
    } catch {
      return { oldDir, newDir, dirRenamed: false };
    }
    this.dirById.set(todoId, newDir);
    const meta = readTaskMeta(newDir);
    this.cache.set(todoId, meta);
    return { oldDir, newDir, dirRenamed: true };
  }

  dirNameFor(todoId: ULID, title: string): string {
    return `${todoId.slice(0, 6)}-${slugify(title || UNTITLED_SLUG)}`;
  }

  preferredDirName(todoId: ULID, title: string): string {
    const base = this.dirNameFor(todoId, title);
    let candidate = base;
    let suffix = 1;
    while (existsSync(join(this.todosDir, candidate))) {
      const owner = this.ownerOfDir(candidate);
      if (owner === todoId) break;
      suffix += 1;
      candidate = `${base}-${suffix}`;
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

export interface ProgressLogStorage {
  record(todoId: ULID, percent: number, note: string | null, now: number): ProgressLogEntry;
  list(todoId: ULID): ProgressLogEntry[];
  updateNote(entryId: string, note: string | null): ProgressLogEntry | null;
}

export { PROGRESS_MERGE_WINDOW_MS };

export function mergeProgressEntry(
  entries: ProgressLogEntry[],
  todoId: ULID,
  percent: number,
  note: string | null,
  now: number,
  newId: () => ULID,
): { entries: ProgressLogEntry[]; entry: ProgressLogEntry } {
  const sorted = [...entries].sort((a, b) => a.createdAt - b.createdAt);
  const latest = sorted
    .filter((entry) => entry.createdAt >= now - PROGRESS_MERGE_WINDOW_MS)
    .pop();
  const noteMatches =
    latest !== undefined &&
    ((latest.note === null && note === null) ||
      (latest.note !== null && note !== null && latest.note === note));
  if (latest && noteMatches) {
    const merged: ProgressLogEntry = { ...latest, percent };
    const next = sorted.map((entry) => (entry.id === latest.id ? merged : entry));
    return { entries: next, entry: merged };
  }
  const entry: ProgressLogEntry = {
    id: newId(),
    todoId,
    percent,
    note,
    createdAt: now,
  };
  return { entries: [...sorted, entry], entry };
}

export class FileProgressLog implements ProgressLogStorage {
  constructor(
    private readonly store: TaskMetaStore,
    private readonly newId: () => ULID,
  ) {}

  record(todoId: ULID, percent: number, note: string | null, now: number): ProgressLogEntry {
    let entry!: ProgressLogEntry;
    this.store.update(todoId, (meta) => {
      const merged = mergeProgressEntry(
        meta.progressLog,
        todoId,
        percent,
        note,
        now,
        this.newId,
      );
      meta.progressLog = merged.entries;
      entry = merged.entry;
    });
    return entry;
  }

  list(todoId: ULID): ProgressLogEntry[] {
    return [...this.store.read(todoId).progressLog].sort(
      (a, b) => b.createdAt - a.createdAt,
    );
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
        return next;
      });
    });
    return updated;
  }
}

export class MemoryProgressLog implements ProgressLogStorage {
  private readonly byTask = new Map<ULID, ProgressLogEntry[]>();

  constructor(private readonly newId: () => ULID) {}

  record(todoId: ULID, percent: number, note: string | null, now: number): ProgressLogEntry {
    const merged = mergeProgressEntry(
      this.byTask.get(todoId) ?? [],
      todoId,
      percent,
      note,
      now,
      this.newId,
    );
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
