export type ULID = string;

export type TodoStatus = 'next' | 'doing' | 'done' | 'cancelled' | 'blocked';
export type Priority = 'very-low' | 'low' | 'medium' | 'high' | 'very-high';
export type TodoKind = 'task' | 'group';

export interface TagDef {
  name: string;
  color: string;
}

export interface TagCatalogEntry extends TagDef {
  retiredAt: number | null;
}

export const TODO_STATUSES: readonly TodoStatus[] = [
  'next',
  'doing',
  'done',
  'cancelled',
  'blocked',
];

export const PRIORITIES: readonly Priority[] = [
  'very-low',
  'low',
  'medium',
  'high',
  'very-high',
];

export const WORK_SEGMENT_MS = 60 * 60 * 1000;
export const WORK_CONFIRM_MS = 10 * 60 * 1000;
export const PROGRESS_MERGE_WINDOW_MS = 5 * 60_000;

export interface TaskWorkSession {
  elapsedMs: number;
  startedAt: number | null;
}

export const WORK_ACTIVITY_LABELS = {
  start: '开始处理',
  pause: '暂停处理',
  resume: '继续处理',
  end: '结束处理',
  timeout: '超时自动结束处理',
} as const;

export interface TaskWorkEvent {
  action: keyof typeof WORK_ACTIVITY_LABELS;
  at: number;
  title: string;
}

export type TaskWorkCommand = 'start' | 'pause' | 'resume' | 'end' | 'continue';

export function workPinRank(task: { status: string; workSession?: TaskWorkSession }): number {
  if (task.status !== 'doing' || !task.workSession) return 0;
  return task.workSession.startedAt === null ? 1 : 2;
}

export function workElapsed(session: TaskWorkSession, now: number): number {
  return Math.min(
    WORK_SEGMENT_MS,
    session.elapsedMs +
      (session.startedAt === null ? 0 : Math.max(0, now - session.startedAt)),
  );
}

export function workReminderAt(session: TaskWorkSession): number {
  return session.startedAt === null
    ? Infinity
    : session.startedAt + WORK_SEGMENT_MS - session.elapsedMs;
}

export interface TaskLinkParameter {
  key: string;
  label: string;
  type: 'text' | 'number' | 'path' | 'array' | 'enum';
  required: boolean;
  defaultValue: string;
  pattern?: string;
  patternMessage?: string;
  minItems?: number;
  maxItems?: number;
  options?: Array<{ label: string; value: string }>;
}

export interface TaskLinkTemplate {
  id: string;
  name: string;
  icon: string;
  description: string;
  content: string;
  parameters: TaskLinkParameter[];
  enabled: boolean;
  version: number;
}

export interface TaskAppLinkSnapshot {
  app: {
    id: string;
    name: string;
    icon: string;
    scheme: string;
  };
  template: TaskLinkTemplate;
  parameters: Record<string, string>;
}

export interface TaskDirectAppLink {
  name: string;
  icon: string;
}

export type LocalLinkKind = 'file' | 'directory';

export interface Todo {
  workSession?: TaskWorkSession;
  workEvents?: TaskWorkEvent[];
  kind?: TodoKind;
  metadata?: Record<string, string>;
  id: ULID;
  title: string;
  status: TodoStatus;
  priority: Priority;
  dueAt: number | null;
  bodyPath: string;
  createdAt: number;
  updatedAt: number;
  doneAt: number | null;
  cancelledAt?: number | null;
  tags: string[];
  attachmentIds: ULID[];
  /** Counts by registered document kind. Generic packages never interpret a
   *  kind name; document UI uses the editor contribution for presentation. */
  documentCounts: Readonly<Record<string, number>>;
  parentId: ULID | null;
  /** Sparse manual ordering within one parent. Legacy todo.json files read as 0. */
  displayOrder: number;
  archivedAt: number | null;
  deletedAt: number | null;
  progress: number;
  plannedFor: string | null;
  selectedDocTab: string | null;
}

export interface TodoCreate {
  kind?: TodoKind;
  metadata?: Record<string, string>;
  title: string;
  status?: TodoStatus;
  priority?: Priority;
  dueAt?: number | null;
  tags?: string[];
  parentId?: ULID | null;
  plannedFor?: string | null;
}

export interface TodoPatch {
  metadata?: Record<string, string>;
  title?: string;
  status?: TodoStatus;
  priority?: Priority;
  dueAt?: number | null;
  tags?: string[];
  parentId?: ULID | null;
  archivedAt?: number | null;
  progress?: number;
  plannedFor?: string | null;
}

export interface TodoFilter {
  status?: TodoStatus[];
  priority?: Priority[];
  tag?: string[];
  dueBefore?: number | null;
  dueAfter?: number | null;
  search?: string;
  parentId?: ULID | null;
  includeArchived?: boolean;
  archivedSince?: number;
  archivedOnly?: boolean;
  deletedOnly?: boolean;
}

export interface TodoStats {
  total: number;
  byStatus: Record<TodoStatus, number>;
  completionRate7d: number;
  avgDoneLatencyMs: number;
}

export interface GitHistoryEntry {
  sha: string;
  message: string;
  authorTs: number;
}

export interface ProgressLogEntry {
  id: ULID;
  todoId: ULID;
  percent: number;
  note: string | null;
  createdAt: number;
}

export type DocumentKind = string;

/**
 * Main-process metadata for one document format. Optional editor packages
 * contribute these definitions while the core owns persistence and listing.
 */
export interface DocumentFileType {
  readonly kind: DocumentKind;
  readonly label: string;
  readonly fileExtensions: readonly string[];
  readonly exactFileNames?: readonly string[];
  readonly order?: number;
  readonly atomicWrite?: boolean;
  readonly referenceKind?: 'file' | 'drawing';
  readonly supportsVersionDescription?: boolean;
  initialContent?: (label: string) => string;
  validateContent?: (content: string) => void;
}

export interface TaskFileEntry {
  fileName: string;
  label: string;
  kind: DocumentKind;
  sizeBytes: number;
  mtimeMs: number;
}

export interface TodoLink {
  appLink?: TaskAppLinkSnapshot | null;
  directAppLink?: TaskDirectAppLink;
  localKind?: LocalLinkKind;
  id: ULID;
  todoId: ULID;
  title: string | null;
  url: string;
  description: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface DrawingMeta {
  fileName?: string;
  id: ULID;
  todoId: ULID;
  title: string | null;
  thumbPath: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface SearchHit {
  todo: Todo;
  snippet: string;
  score: number;
  kind?: SearchResultKind;
  sourceTitle?: string | null;
  sourceSubtitle?: string | null;
  contentHit?: boolean;
  documentName?: string | null;
  linkHit?: boolean;
  linkId?: string | null;
  linkName?: string | null;
  linkUrl?: string | null;
  linkOpensApp?: boolean;
  attachmentId?: string | null;
  attachmentName?: string | null;
}

export type SearchResultKind = 'task' | 'document' | 'link' | 'attachment';

export interface SearchResultGroup {
  kind: SearchResultKind;
  count: number;
}

export type SearchScope = 'active' | 'archived' | 'all';

export interface SearchFilters {
  status?: TodoStatus[];
  priority?: Priority[];
  tags?: string[];
  scope?: SearchScope;
}

export interface SearchFacetValue {
  value: string;
  count: number;
}

export interface SearchFacets {
  status: SearchFacetValue[];
  priority: SearchFacetValue[];
  tags: SearchFacetValue[];
  scope: SearchFacetValue[];
}

export interface TaskSearchResult {
  hits: SearchHit[];
  groups: SearchResultGroup[];
  facets: SearchFacets;
  total: number;
}

export interface InboxAttachment {
  id: ULID;
  todoId: ULID;
  filePath: string;
  mime: string;
  createdAt: number;
}

export function validateTaskMetadata(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('元数据必须是 KV 对象');
  }
  const entries = Object.entries(value);
  if (entries.length > 100) throw new Error('元数据最多 100 项');
  const result: Record<string, string> = {};
  for (const [key, text] of entries) {
    if (!key.trim() || key.length > 100 || key.includes('\0')) {
      throw new Error('元数据键不能为空，且最多 100 字符');
    }
    if (['__proto__', 'constructor', 'prototype'].includes(key)) {
      throw new Error('元数据键不可使用保留名称');
    }
    if (typeof text !== 'string' || text.length > 10000 || text.includes('\0')) {
      throw new Error('元数据值必须是字符串，且最多 10000 字符');
    }
    result[key] = text;
  }
  if (JSON.stringify(result).length > 65536) {
    throw new Error('元数据总长度最多 64K 字符');
  }
  return result;
}

export function localDateKey(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate(),
  ).padStart(2, '0')}`;
}

export function selectCompactTasks(todos: readonly Todo[], today = localDateKey()): Todo[] {
  return todos
    .filter(
      (todo) =>
        todo.kind !== 'group' &&
        ['next', 'doing', 'blocked'].includes(todo.status) &&
        todo.archivedAt === null &&
        todo.deletedAt === null,
    )
    .sort(
      (a, b) =>
        workPinRank(b) - workPinRank(a) ||
        (workPinRank(a) ? b.updatedAt - a.updatedAt : 0) ||
        Number(b.plannedFor === today) - Number(a.plannedFor === today) ||
        (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity) ||
        b.updatedAt - a.updatedAt ||
        a.id.localeCompare(b.id),
    );
}

export function drawingFileId(todoId: string, fileName: string): string {
  return `file:${encodeURIComponent(todoId)}:${encodeURIComponent(fileName)}`;
}

export interface TagCatalogSettings {
  getTagCatalog(): TagCatalogEntry[];
  setTagCatalog(entries: TagCatalogEntry[]): void;
}

export interface TagCatalogEntryWithCounts extends TagCatalogEntry {
  activeCount: number;
  historicalCount: number;
}

export interface CleanupPreviewUnused {
  name: string;
  historicalCount: number;
}

export interface CleanupPreviewSimilar {
  name: string;
  activeCount: number;
}

export interface CleanupPreviewSimilarGroup {
  key: string;
  target: string;
  members: CleanupPreviewSimilar[];
}

export interface CleanupPreview {
  unused: CleanupPreviewUnused[];
  similar: CleanupPreviewSimilarGroup[];
}

export interface CleanupActions {
  retire?: string[];
  merges?: { sources: string[]; target: string }[];
}

export interface CleanupSkippedEntry {
  name: string;
  reason: string;
}

export interface CleanupApplyResult {
  affectedTodoIds: string[];
  skipped: CleanupSkippedEntry[];
}
