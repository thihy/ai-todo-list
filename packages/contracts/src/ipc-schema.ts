// Single source of truth for IPC channels. Imported by main (router), preload (expose), renderer (ipc-client).
// Any channel not declared here is rejected by the router as "unknown_channel".
import type { CaptureRect, ScreenshotState } from './screenshot.js';
import type { AppLinkInput, DirectAppLinkInput, LinkAppEntry, LinkApplication, LinkDiscovery } from './app-links.js';
import type { AICompactionNotice } from './ai-compaction.js';
import type { ModelTokenLimits } from './model-token-limits.js';
import type { SandboxDiagnostic, SandboxNetworkMode, ShellExecutionMode } from './shell-execution.js';
import type { AutomationRun } from './index.js';

import type {
  DrawingMeta,
  GitHistoryEntry,
  InboxAttachment,
  LocalLinkKind,
  ProgressLogEntry,
  SearchFilters,
  TagDef,
  TaskFileEntry,
  TaskSearchResult,
  Todo,
  TodoCreate,
  TodoFilter,
  TodoLink,
  TodoPatch,
  TodoStats,
  ULID,
} from './index.js';
import type {
  AIModel,
  AIProvider,
  AIMemoryEntry,
  AISettings,
  AIStreamEvent,
  CustomProviderInput,
  PermissionRequest,
  PermissionResponse,
  UserQuestionAnswer,
  UserApprovalAnswer,
} from './ai-types.js';

// ----- Generic envelope -----

export interface IpcSuccess<T> { ok: true; data: T }
export interface IpcFailure { ok: false; code: string; message: string }
export type IpcResult<T> = IpcSuccess<T> | IpcFailure;

export interface IpcChannel<Req, Res> {
  channel: string;
  request: Req;
  response: Res;
}

// ----- todo.* -----

export interface TodoListReq { filter?: TodoFilter }
export interface TodoGetReq { id: ULID }
export interface TodoCreateReq { input: TodoCreate }
export interface TodoUpdateReq { id: ULID; patch: TodoPatch }
export interface TodoDeleteReq { id: ULID }
export interface TodoRestoreReq { id: ULID }
export interface TodoMoveReq { id: ULID; parentId: ULID | null; beforeId?: ULID | null }
export interface TodoBatchUpdateReq { ids: ULID[]; patch: TodoPatch }
export interface TodoSearchReq {
  query: string;
  limit?: number;
  filters?: SearchFilters;
}
export interface TodoStatsReq { windowDays?: number }
export interface TodoSetSelectedDocReq { todoId: ULID; tabId: string | null }

// ----- progress.* -----
//
// User-facing progress system (schema v10). progress.log is the "录入进展"
// path: sets the task's progress field AND appends a progress timeline entry with
// the user's optional one-line note, returning the new entry + refreshed
// todo. progress.list returns the audit timeline newest-first.

export interface ProgressLogReq { todoId: ULID; percent: number; note?: string }
export interface ProgressLogRes { entry: ProgressLogEntry; todo: Todo }
export interface ProgressListReq { todoId: ULID }
export interface ProgressUpdateNoteReq { entryId: string; note: string | null }

// ----- document.* -----
//
// Task documents are FILES (schema v21). The task directory is the only
// source of truth for "what documents exist"; `fileName` is a document's
// identity everywhere below (labels get renamed, file names only move when
// the file moves). Current content is read directly from the local file.
// No database document state or version history is maintained.

export interface DocumentListReq { todoId: ULID }
export interface DocumentListRes { files: TaskFileEntry[] }
/** Create a new note_md document. The main process allocates a collision-free
 *  file name (`文档` → `文档_1` → …) and returns the entry that actually
 *  landed on disk — the label always equals the file name. */
export interface DocumentCreateReq { todoId: ULID; title?: string | null; kind?: string }
/** Drop the scan cache for one task and re-read the directory. Surfaces files
 *  the user added / removed outside the app (editor button on the tab bar). */
export interface DocumentRefreshReq { todoId: ULID }
export interface DocumentRefreshRes { files: TaskFileEntry[] }
export interface DocumentReadReq { todoId: ULID; fileName: string }
export interface DocumentReadRes { content: string; version: number }
export interface DocumentWriteReq { todoId: ULID; fileName: string; content: string; expectVersion?: number }
export interface DocumentWriteRes { version: number; updatedAt: number }
/** Rename a document by moving its file. Returns the name that actually
 *  landed on disk (`架构` → `架构_1` when that name is taken). Renaming
 *  progress.md is a no-op — its name is fixed. */
export interface DocumentRenameReq { todoId: ULID; fileName: string; title: string }
export interface DocumentRenameRes { fileName: string; label: string }
/** Delete a document by removing its file from the task directory. */
export interface DocumentRemoveReq { todoId: ULID; fileName: string }
export interface DocumentWindowOpenReq {
  todoId: ULID;
  fileName: string;
  documentKind: string;
  tabId: string;
}
export interface DocumentWindowOpenRes { windowId: number }
export interface DocumentWindowStatusReq { todoId: ULID; fileName: string }
export interface DocumentWindowStatusRes { open: boolean }
export interface DocumentWindowContextRes {
  todoId: ULID;
  fileName: string;
  documentKind: string;
  tabId: string;
  taskTitle: string;
  isGroup: boolean;
  documentTitle: string;
  conversation: AIConversation;
}
export interface DocumentImportReq {
  todoId: ULID;
  paths?: string[];
  importOptions?: Record<string, boolean>;
  /** Compatibility field for callers built before editor import options. */
  markdownAsMindMap?: boolean;
}
// ----- link.* -----
//
// A task's saved links live in the task's todo.json (v36+) — a link has no
// file, so it can't be derived from the task directory the way a document is.
// link.fetchMeta runs in the main process: the renderer can't fetch arbitrary
// URLs (CORS), so main GETs the page, parses the first chunk of HTML for
// <title> + <meta description> / og:description, and returns them so the
// add-link dialog can prefill. Best-effort: failures return empty strings,
// never an error, so the user can still type the fields manually.

export interface LinkListReq { todoId: ULID }
export interface LinkAddReq { todoId: ULID; title?: string | null; url: string; description?: string | null; appLink?: AppLinkInput; directAppLink?: DirectAppLinkInput; localKind?: LocalLinkKind }
export interface LinkRemoveReq { id: ULID }
export interface LinkFetchMetaReq { url: string }
export interface LinkFetchMetaRes {
  title: string;
  description: string;
  /** Final URL after redirects (useful when the input was a shortlink). */
  resolvedUrl: string;
}

// ----- content.* -----

export interface ContentReadBodyReq { id: ULID }
export interface ContentReadBodyRes { markdown: string; version: number }
export interface ContentWriteBodyReq { id: ULID; markdown: string; expectVersion?: number }
export interface ContentWriteBodyRes { version: number; updatedAt: number }
export interface ContentHistoryReq { id: ULID }
/** 正文历史归 Git：按提交 SHA 恢复，不再用数据库里的自增版本号。 */
export interface ContentRestoreVersionReq { id: ULID; sha: string }

/** Git-backed save history — Git 是正文历史的唯一来源。
 *  `available: false` means git isn't on PATH — the editor's History button
 *  then quietly hides itself. */
export interface ContentGitHistoryReq { id: ULID }
export interface ContentGitHistoryRes {
  available: boolean;
  entries: GitHistoryEntry[];
}
export interface ContentGitRestoreReq { id: ULID; sha: string }

// ----- drawing.* -----

import type { DrawingExportResult } from './index.js';
export interface DrawingListReq { todoId: ULID }
export interface DrawingReadReq { id: ULID }
export interface DrawingSaveReq { todoId: ULID; id?: ULID; title?: string; scene: unknown }
export interface DrawingDeleteReq { id: ULID }
export interface DrawingRenameReq { id: ULID; title: string }
export interface DrawingThumbSetReq { id: ULID; dataUrl: string }
/** 画布握手三件套：就绪上报 / 卸载上报 / apply 回执。请求体直接用
 *  contracts 里的形状，不再重复定义一份 —— 两边一旦漂移，
 *  回执就会对不上 opId，工具会一直等到超时。 */
export interface DrawingCanvasReadyReq { drawingId: string }
export interface DrawingCanvasGoneReq { drawingId: string }
export interface DrawingAppliedReq {
  opId: string;
  drawingId: string;
  ok: boolean;
  error?: string;
}

// ----- inbox.* -----

export interface InboxAttachReq { id: ULID; filePath: string; mime: string }
export interface InboxAttachBlobReq {
  todoId: ULID;
  /** data: URL (e.g. `data:image/png;base64,...`) of the pasted image. */
  dataUrl: string;
  filename: string;
  mime: string;
}

export interface InboxListReq { todoId: ULID }
export interface InboxReadRes { dataUrl: string; mime: string; filename: string }
export interface InboxIdReq { id: ULID }
/** Renderer -> main: rename an inbox attachment. Updates the companion
 *  `task_documents.title` row and rewrites every `![oldAlt](attachment://<id>)`
 *  in that task's progress / note_md documents so the inline image label stays
 *  in sync with the attachment's display name. */
export interface InboxRenameReq { id: ULID; title: string }

// ----- ai.* -----

/** Renderer -> main: kick off a streaming AI invocation. */
export interface AIAskReq {
  /** Stable display-message group across explicit retries; not a task id. */
  retryGroupId?: string;
  prompt: string;

  conversationId: string;
  model?: AIModel;
  tools?: string[];
  /** Caller-generated id so the renderer can match streamed token/done events
   *  before the IPC response resolves. Main falls back to generating one if
   *  omitted — but then the renderer can't correlate early stream events. */
  invocationId?: string;
  /** Prior conversation turns (user/assistant) sent so the model has multi-turn
   *  context. `prompt` is the newest user message, appended after these. */
  history?: { role: 'user' | 'assistant'; content: string }[];
  /** Explicit user intent for this turn. `'create-task'` flips main into the
   *  create-task envelope path (see `src/shared/task-creation.ts`); absent or
   *  `'chat'` keeps the request as a normal chat turn. Main validates the
   *  value and rejects anything else with `bad_request`. */
  intent?: 'chat' | 'create-task';
}
export interface AIAskRes {
  invocationId: string;
  costUsd: number;
  /** Output token count for this turn — lets the renderer compute tok/s
   *  metrics from the IPC reply itself (the streaming useEffect that
   *  normally computes metrics bails once streamingTurnId clears, which
   *  races the IPC resolve). */
  tokensOut?: number;
  /** The assistant's final text for this turn. The streaming useEffect
   *  normally seeds a text block from the `done` ai:stream event's content,
   *  but that useEffect bails once streamingTurnId clears — and the IPC
   *  resolve can win that race, leaving the turn with no text block (the
   *  "思考中… 然后没有任何内容" bug in the UI path). Seeding from the IPC
   *  reply is authoritative and race-free. */
  content?: string;
}
/** Cancel the in-flight turn on a conversation. The renderer should pass the
 *  same conversationId it used for ai.ask. */
export interface AIStreamCancelReq { conversationId: string; invocationId?: string }
export interface AIHealthRes {
  ok: boolean;
  mode: 'real' | 'shim';
  latencyMs?: number;
  error?: string;
}
export interface AIModelsRes { models: AIModel[] }
export type AIGetMemoryReq = Record<string, never>;
export interface AIForgetMemoryReq { id: ULID }

export interface AIConversation {
  automationId?: string | null;
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  archived: boolean;
  /** L3-J: short preview of the last non-tool turn (user prompt or
   *  assistant answer — whichever came last). Computed lazily by
   *  ai.conversation.list from the JSONL log; absent for sessions
   *  with no turns yet, or when the list call omitted history
   *  computation for cost reasons. */
  lastMessagePreview?: string;
  /** L3-J: total turn count (user + assistant; tools are not counted
   *  toward the conversation "depth"). Same lazy-compute caveat as
   *  lastMessagePreview. */
  messageCount?: number;

  permissionPreset?: string | null;
  /** Document-bound conversations keep their editor target in metadata so a
   *  detached window can reopen the same thread even when another window has
   *  since changed the global app focus. */
  todoId?: string | null;
  documentFileName?: string | null;
  documentKind?: string | null;
}

export interface AIConversationListReq {
  includeArchived?: boolean;
  /** 每页条数；缺省 10，上限 50（main 夹紧）。 */
  limit?: number;
  /** 从第几条开始；缺省 0。配合 limit 做「显示更多」分页。 */
  offset?: number;
}
export interface AIConversationListRes {
  conversations: AIConversation[];
  /** 命中总数（含 offset 之前的所有行），方便 UI 展示「共 N 条」。 */
  total: number;
  /** 当前页之后还剩多少条未加载。`remaining > 0` ⇒ 还有可加载的页。 */
  remaining: number;
}

export interface AIPermissionPresetOption {
  value: string;
  name: string;
  description?: string;
}

export interface AIPermissionPresetGetReq { conversationId?: string }
export interface AIPermissionPresetGetRes {

  current: string | null;
  /** 用户在 DB 里存的意图；从未选过为 null。 */
  stored: string | null;
  /** 该会话实际生效的值 —— stored ?? current ?? defaultPreset。 */
  effective: string;

  defaultPreset: string;

  options: AIPermissionPresetOption[];
}

export interface AIPermissionPresetSetReq {
  conversationId: string;
  preset: string;
}
export interface AIPermissionPresetSetRes {
  /** 落库后的用户意图值。 */
  stored: string;
  /** 是否已经推给 live session（false = 会话尚未建立，等首轮 pin）。 */
  applied: boolean;
}

/** danger-full-access 的二次确认（原生 dialog，跟随系统主题）。
 *  与 ai.conversation.confirmDelete 同一模式。 */
export interface AIPermissionPresetConfirmReq { preset: string }
export interface AIPermissionPresetConfirmRes { confirmed: boolean }

export interface AIConversationCreateReq {
  title?: string;
  todoId?: string;
  /** Stable per-document conversation key. Only valid together with todoId. */
  documentFileName?: string;
  documentKind?: string;
}
export interface AIConversationCreateRes { conversation: AIConversation }

export interface AIConversationRenameReq { id: string; title: string }
export interface AIConversationRenameRes { conversation: AIConversation }

export interface AIConversationArchiveReq { id: string }
export interface AIConversationUnarchiveReq { id: string }
export interface AIConversationDeleteReq { id: string }

export interface AIConversationDeleteRes { /** True if the row existed and was deleted. */ deleted: boolean }

/** L3-F: native themed confirmation before deleting a conversation.
 *  Returns { confirmed } from dialog.showMessageBox so the AIPane can
 *  branch without a blocking window.confirm() (which renders unthemed
 *  on Win11 and breaks the visual flow). */
export interface AIConversationConfirmDeleteReq { id: string; title: string }
export interface AIConversationConfirmDeleteRes { confirmed: boolean }

/** 批量硬删除多行 + JSONL 清理。ids 长度上限 200（main 端夹紧）。 */
export interface AIConversationDeleteManyReq { ids: string[] }
export interface AIConversationDeleteManyRes {
  /** 实际删除的 DB 行数（≤ ids.length，因为有 id 可能不存在）。 */
  deleted: number;
}

/** 批量删除的主题化 confirm —— 复用 L3-F 的 dialog.showMessageBox 模式，
 *  把"删除 N 条"做成一个原生警告弹窗而非连续 N 次。titles 可选，前 3 个
 *  会拼到 detail 里作为示例（"删除选中的 5 条对话？（含："foo"、"bar"…"）"。
 *  UI 在 Settings → 数据 → AI 对话保留 旁边。 */
export interface AIConversationConfirmDeleteManyReq { count: number; titles?: string[] }
export interface AIConversationConfirmDeleteManyRes { confirmed: boolean }

export interface AIConversationHistoryReq { id: string }
/** Mirrors AIRuntime.HistoryTurn — see packages/desktop/app/main/ai/runtime.ts.
 *  The `intent` field on user turns is preserved through foldHistory so the
 *  renderer can render the create-task operation card for older turns too
 *  (not just the live one). Absent on non-create-task turns.
 *  Tool turns carry a stable `callId` (synthesised `orphan-N` when no
 *  matching call/result was on the wire) and an explicit `state` so the
 *  renderer can distinguish "args = {}" from "未记录输入" and "missing-
 *  result" from a real failure. */
export type AIConversationHistoryTurn =
  | { type: 'compaction'; notice: AICompactionNotice }
  | { type: 'user'; text: string; intent?: 'chat' | 'create-task' }
  | { type: 'assistant'; text: string; reasoning?: string; error?: string }
  | {
      type: 'tool';
      callId: string;
      name: string;
      args?: unknown;
      toolTitle?: string;
      ok: boolean;
      data?: unknown;
      presentationMeta?: unknown;
      error?: string;
      state: 'done' | 'error' | 'stopped' | 'missing-call' | 'missing-result';
      argsKnown: boolean;
    };
export interface AIConversationHistoryRes { turns: AIConversationHistoryTurn[] }

// ----- permission.* -----

export interface PermissionPromptReq {
  request: PermissionRequest;
  /** Renderer responds with PermissionResponse */
  decision: PermissionResponse;
}

// ----- settings.* -----

export type SettingsGetReq = Record<string, never>;
export interface SettingsSetReq {
  calendarDay?: { date: string; mark: import('./renderer-api.js').CalendarDayMark | null };
  shellExecutionMode?: ShellExecutionMode;
  modelLimits?: Record<string, ModelTokenLimits>;
  aiEnterAction?: 'queue' | 'steer';
  sandboxWriteDirs?: string[];
  sandboxNetworkMode?: SandboxNetworkMode;
  skillDirs?: string[];
  provider?: AIProvider;
  model?: AIModel;
  streaming?: boolean;
  apiKey?: string; // write-only; reading returns redacted form
  dataDir?: string; // absolute path to data directory; relocates on next launch
  // Replace the whole custom-providers list (apiKey-preserved merge server-side).
  customProviders?: CustomProviderInput[];
  // Select which custom instance is active when provider==='custom'.
  customProviderId?: string | null;
  // Replaces the fixed Pi Agent system prompt. Empty restores the bundled
  // resources/ai/system-prompt.md content.
  systemPrompt?: string;
  // User-Agent header sent on LLM provider requests. Empty = adapter default
  // (Pi SDK 默认值). See llm-adapter.ts — override is via a custom
  // `fetch`, not profile headers (the adapter strips/reserves `user-agent`).
  userAgent?: string;
  // Auto-archive: archive done/cancelled tasks older than N minutes. 0 = never.
  archiveAfterMinutes?: number;
  // Tag catalog (name + colour). Since v35 the catalog lives in the
  // config file (PersistedSettings.tags); this field is accepted for
  // forward-compat callers but the settings store IGNORES writes to it —
  // the catalog is owned by the tag service. UI flows through tag.*
  // channels.
  tags?: TagDef[];
  // Daily reminder time for the 「今日待办」 guide / OS notification, format HH:MM.
  dailyPlanReminderTime?: string;
  dailyPlanReminderEnabled?: boolean;
  // Last day the startup guide was resolved (shown + confirmed/skipped).
  // ISO `YYYY-MM-DD` in local time. Renderer writes this after a guide session.
  lastPlanGuideDate?: string | null;
  // Snooze deadline (epoch ms) set by 「改天再提醒」. Until this passes, no
  // boot guide or scheduled reminder fires. Renderer clears it on next launch.
  snoozePlanGuideUntil?: number | null;
  // AUTO-UPDATE toggle — when false the 5 s post-startup background
  // check is skipped; the manual "检查更新" button is unaffected.
  // Defaults to true (existing installs keep their behaviour).
  autoUpdate?: boolean;
  // AI 助手「对话列表」容量上限：未归档对话超过此数时，ai.conversation.create
  // 会自动物理删除最老的。0 = 不限。默认 100。
  maxConversations?: number;
}
export interface SettingsGetRes extends AISettings {
  /** Built-in fixed Pi Agent system prompt shown as the editable default. */
  systemPromptDefault: string;
  aiEnterAction: 'queue' | 'steer';
  sandboxWriteDirs: string[];
  sandboxNetworkMode: SandboxNetworkMode;
  skillDirs: string[];
  standardSkillDir: string;
  dataDir: string;
  archiveAfterMinutes: number;
  // Tag catalog — read-only mirror for backward-compat callers. The
  // authoritative catalog lives in the config file; the renderer must
  // read tags via tag.activeCatalog instead.
  tags: TagDef[];
  dailyPlanReminderTime: string;
  dailyPlanReminderEnabled?: boolean;
  lastPlanGuideDate: string | null;
  snoozePlanGuideUntil: number | null;
  /** SEC-01 — current bridge state. `enabled` reflects persistence;
   *  `token` is the live capability token (returned once on rotation
   *  / enable so the user can copy it). When `enabled: false`, `token`
   *  is still returned if one exists, so the user can re-enable without
   *  losing it. `socketPath` is computed by main and surfaces the actual
   *  bind address for clients to connect to. */
  sdkBridge: {
    enabled: boolean;
    token: string | null;
    socketPath: string;
  };
  /** Auto-updater master switch. See PersistedSettings#autoUpdate. */
  autoUpdate: boolean;
  /** AI 助手「对话列表」容量上限。0 = 不限。默认 100。
   *  See PersistedSettings#maxConversations. */
  maxConversations: number;
  /** Selected PowerPoint template. A future .pptx document copies this file. */
  pptTemplatePath: string | null;
  pptTemplateName: string | null;
  /** Effective directory shared by AI file tools and composer attachments. */
  aiWorkspaceDir: string;
}
export interface SettingsChooseDataDirRes {
  /** Chosen path, or null if the user cancelled the dialog. */
  path: string | null;
}
export interface SettingsPptTemplateRes {
  path: string | null;
  fileName: string | null;
}

// ----- tag catalog (config-file backed since v35) -----
//
// name is the identity; retired_at null = active.
// activeCount counts tasks with deleted_at IS NULL AND archived_at IS
// NULL that carry the name; historicalCount counts everything else
// (deleted or archived). The DB layer guarantees COUNT(DISTINCT) so a
// duplicate tag association can't double-count.

export interface TagCatalogRow {
  name: string;
  color: string;
  /** Epoch ms; null = active. */
  retiredAt: number | null;
}

export interface TagCatalogEntry extends TagCatalogRow {
  /** Number of valid (non-deleted, non-archived) tasks carrying this name. */
  activeCount: number;
  /** Number of historical (deleted OR archived) tasks carrying this name. */
  historicalCount: number;
}

export interface CleanupPreviewUnused {
  name: string;
  /** Historical task count for context — the UI uses this to remind
   *  the user that retirement only affects the management list, not
   *  those rows. */
  historicalCount: number;
}

export interface CleanupPreviewSimilar {
  name: string;
  activeCount: number;
}

export interface CleanupPreviewSimilarGroup {
  key: string;
  /** Suggested merge target (most-used member). The UI must let the
   *  user override before apply. */
  target: string;
  members: CleanupPreviewSimilar[];
}

export interface CleanupPreview {
  unused: CleanupPreviewUnused[];
  similar: CleanupPreviewSimilarGroup[];
}

export interface CleanupActions {
  /** Names to mark retired_at (and only those — historical task
   *  associations stay intact). */
  retire?: string[];
  /** Source → target merges to apply. Each entry's sources land on
   *  valid-task associations of `target`; INSERT OR IGNORE de-dupes
   *  a task that already has the target tag. */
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

// ----- Channel registry -----

export interface IpcRegistry {
  'pet.snapshot': IpcChannel<void, IpcResult<import('./index.js').PetSnapshot>>;
  'pet.configure': IpcChannel<{ enabled?: boolean; character?: 'cat' | 'dog'; panelOpen?: boolean; motion?: boolean }, IpcResult<void>>;
  'pet.send': IpcChannel<{ id: string; text: string; workId?: string }, IpcResult<void>>;
  'pet.work': IpcChannel<{ id: string; action: 'retry' | 'cancel' }, IpcResult<void>>;
  'pet.stop': IpcChannel<void, IpcResult<void>>;
  'pet.hit': IpcChannel<{ hit: boolean }, IpcResult<void>>;
  'pet.desktop.drag': IpcChannel<{ active: boolean }, IpcResult<void>>;
  'pet.desktop.animation': IpcChannel<{ clip?: string | null; [key: string]: unknown }, IpcResult<void>>;
  'skill.list': IpcChannel<void, IpcResult<import('./assistant-capabilities.js').SkillItem[]>>;
  'skill.install': IpcChannel<{ source?: string }, IpcResult<{ name: string; path: string } | null>>;
  'skill.installBundled': IpcChannel<
    { name: string },
    IpcResult<{ name: string; path: string }>
  >;
  'ai.commands': IpcChannel<{ conversationId?: string }, IpcResult<import('./assistant-capabilities.js').AssistantCommand[]>>;
  'automation.list': IpcChannel<void, IpcResult<import('./index.js').AutomationSnapshot>>;
  'automation.save': IpcChannel<{ id?: string; input: import('./index.js').AutomationInput }, IpcResult<import('./index.js').Automation>>;
  'automation.remove': IpcChannel<{ id: string }, IpcResult<void>>;
  'automation.run': IpcChannel<{ id: string }, IpcResult<AutomationRun>>;
  'app.compact': IpcChannel<{ enabled: boolean; todoId?: string }, IpcResult<void>>;
  'app.pluginPackages': IpcChannel<
    import('./plugin-packages.js').PluginPackageRequest,
    IpcResult<import('./plugin-packages.js').PluginPackageStatus>
  >;
  'app.compactSize': IpcChannel<{ count: number }, IpcResult<void>>;
  'app.compactConfigure': IpcChannel<{ enabled?: boolean; opacity?: number; alwaysOnTop?: boolean }, IpcResult<import('./compact-preferences.js').CompactPreferences>>;
  'app.compactMenu': IpcChannel<undefined, IpcResult<void>>;
  'app.compactTaskMenu': IpcChannel<{ todoId: string; anchor?: { x: number; y: number } }, IpcResult<void>>;
  'app.compactProgress': IpcChannel<{ todoId: string }, IpcResult<void>>;
  'todo.list': IpcChannel<TodoListReq, IpcResult<Todo[]>>;
  'todo.get': IpcChannel<TodoGetReq, IpcResult<Todo | null>>;
  'todo.create': IpcChannel<TodoCreateReq, IpcResult<{ id: ULID; todo: Todo }>>;
  'todo.update': IpcChannel<TodoUpdateReq, IpcResult<Todo>>;
  'todo.work.pinned': IpcChannel<void, IpcResult<Todo[]>>;
  'todo.work.command': IpcChannel<{ id: ULID; command: import('./index.js').TaskWorkCommand }, IpcResult<void>>;
  'todo.delete': IpcChannel<TodoDeleteReq, IpcResult<void>>;
  'todo.restore': IpcChannel<TodoRestoreReq, IpcResult<void>>;
  'todo.move': IpcChannel<TodoMoveReq, IpcResult<Todo>>;
  'todo.batchUpdate': IpcChannel<TodoBatchUpdateReq, IpcResult<Todo[]>>;
  'todo.search': IpcChannel<TodoSearchReq, IpcResult<TaskSearchResult>>;
  'todo.stats': IpcChannel<TodoStatsReq, IpcResult<TodoStats>>;
  'todo.setSelectedDoc': IpcChannel<TodoSetSelectedDocReq, IpcResult<void>>;

  'progress.log': IpcChannel<ProgressLogReq, IpcResult<ProgressLogRes>>;
  'progress.list': IpcChannel<ProgressListReq, IpcResult<ProgressLogEntry[]>>;
  'progress.updateNote': IpcChannel<ProgressUpdateNoteReq, IpcResult<ProgressLogEntry | null>>;

  'document.list': IpcChannel<DocumentListReq, IpcResult<DocumentListRes>>;
  'document.create': IpcChannel<DocumentCreateReq, IpcResult<TaskFileEntry>>;
  'document.refresh': IpcChannel<DocumentRefreshReq, IpcResult<DocumentRefreshRes>>;
  'document.read': IpcChannel<DocumentReadReq, IpcResult<DocumentReadRes>>;
  'document.openOffice': IpcChannel<DocumentReadReq, IpcResult<{ src: string; partition: string }>>;
  'document.closeOffice': IpcChannel<void, IpcResult<boolean>>;
  'document.write': IpcChannel<DocumentWriteReq, IpcResult<DocumentWriteRes>>;
  'document.rename': IpcChannel<DocumentRenameReq, IpcResult<DocumentRenameRes>>;
  'document.remove': IpcChannel<DocumentRemoveReq, IpcResult<void>>;
  'documentWindow.open': IpcChannel<DocumentWindowOpenReq, IpcResult<DocumentWindowOpenRes>>;
  'documentWindow.status': IpcChannel<DocumentWindowStatusReq, IpcResult<DocumentWindowStatusRes>>;
  'documentWindow.context': IpcChannel<void, IpcResult<DocumentWindowContextRes>>;
  'documentWindow.close': IpcChannel<void, IpcResult<boolean>>;
  'document.import': IpcChannel<DocumentImportReq, IpcResult<DocumentListRes>>;
  'document.versionList': IpcChannel<import('./index.js').DocumentVersionListRequest, IpcResult<import('./index.js').DocumentVersionList>>;
  'document.versionSuggestDescription': IpcChannel<import('./index.js').DocumentVersionListRequest, IpcResult<string>>;
  'document.mindMapSuggest': IpcChannel<import('./index.js').MindMapSuggestionRequest, IpcResult<import('./index.js').MindMapProposal>>;
  'document.mindMapCanvasRegister': IpcChannel<import('./index.js').MindMapCanvasRegistration, IpcResult<void>>;
  'document.mindMapCanvasResponse': IpcChannel<import('./index.js').MindMapCanvasResponse, IpcResult<void>>;
  'document.versionRead': IpcChannel<import('./index.js').DocumentVersionTarget & { version: number }, IpcResult<import('./index.js').DocumentVersionContent>>;
  'document.versionCreate': IpcChannel<import('./index.js').DocumentVersionTarget & { description: string; expectedContent?: string }, IpcResult<import('./index.js').DocumentVersion>>;

  'link.list': IpcChannel<LinkListReq, IpcResult<TodoLink[]>>;
  'link.update': IpcChannel<{ id: string; title: string; description: string } & (
    { url: string } | { parameters: Record<string, string>; appLink?: AppLinkInput }
  ), IpcResult<TodoLink>>;
  'link.openApp': IpcChannel<{ id: string }, IpcResult<void>>;
  'appLink.list': IpcChannel<void, IpcResult<LinkAppEntry[]>>;
  'appLink.save': IpcChannel<LinkApplication, IpcResult<LinkAppEntry>>;
  'appLink.remove': IpcChannel<{ id: string }, IpcResult<void>>;
  'appLink.pin': IpcChannel<{ id: string; pinned: boolean }, IpcResult<void>>;
  'appLink.discover': IpcChannel<void, IpcResult<LinkDiscovery>>;
  'appLink.extractIcon': IpcChannel<import('./app-links.js').AppIconRequest, IpcResult<import('./app-links.js').ExtractedAppIcon | null>>;
  'appLink.listInstalledApplications': IpcChannel<void, IpcResult<Array<{ id: string; name: string }>>>;
  'appLink.import': IpcChannel<void, IpcResult<LinkAppEntry[] | null>>;
  'appLink.export': IpcChannel<{ id: string }, IpcResult<boolean>>;
  'appLink.test': IpcChannel<{ application: LinkApplication; templateId: string; parameters: Record<string, string> }, IpcResult<void>>;
  'link.pickFile': IpcChannel<{ kind?: LocalLinkKind }, IpcResult<{ url: string; title: string; localKind: LocalLinkKind } | null>>;
  'link.openLocal': IpcChannel<{ id: string; action: 'open' | 'reveal' }, IpcResult<void>>;
  'link.openWeb': IpcChannel<{ url: string }, IpcResult<void>>;
  'link.add': IpcChannel<LinkAddReq, IpcResult<TodoLink>>;
  'link.remove': IpcChannel<LinkRemoveReq, IpcResult<void>>;
  'link.fetchMeta': IpcChannel<LinkFetchMetaReq, IpcResult<LinkFetchMetaRes>>;

  'content.readBody': IpcChannel<ContentReadBodyReq, IpcResult<ContentReadBodyRes>>;
  'content.writeBody': IpcChannel<ContentWriteBodyReq, IpcResult<ContentWriteBodyRes>>;
  'content.history': IpcChannel<ContentHistoryReq, IpcResult<GitHistoryEntry[]>>;
  'content.restoreVersion': IpcChannel<ContentRestoreVersionReq, IpcResult<void>>;
  'content.gitHistory': IpcChannel<ContentGitHistoryReq, IpcResult<ContentGitHistoryRes>>;
  'content.gitRestore': IpcChannel<ContentGitRestoreReq, IpcResult<void>>;

  'drawing.list': IpcChannel<DrawingListReq, IpcResult<DrawingMeta[]>>;
  'drawing.read': IpcChannel<DrawingReadReq, IpcResult<unknown>>;
  'drawing.save': IpcChannel<DrawingSaveReq, IpcResult<DrawingMeta>>;
  'drawing.delete': IpcChannel<DrawingDeleteReq, IpcResult<void>>;
  'drawing.rename': IpcChannel<DrawingRenameReq, IpcResult<DrawingMeta>>;
  'drawing.setThumb': IpcChannel<DrawingThumbSetReq, IpcResult<void>>;
  'drawing.canvasReady': IpcChannel<DrawingCanvasReadyReq, IpcResult<void>>;
  'drawing.canvasGone': IpcChannel<DrawingCanvasGoneReq, IpcResult<void>>;
  'drawing.applied': IpcChannel<DrawingAppliedReq, IpcResult<void>>;
  'drawing.exported': IpcChannel<DrawingExportResult, IpcResult<void>>;
  'drawing.contextResult': IpcChannel<import('./index.js').DrawingContextResult, IpcResult<void>>;
  'drawing.engineResult': IpcChannel<import('./index.js').DrawingEngineResult, IpcResult<void>>;
  'drawing.export': IpcChannel<DrawingReadReq, IpcResult<DrawingExportResult>>;

  'inbox.attach': IpcChannel<InboxAttachReq, IpcResult<InboxAttachment>>;
  'inbox.attachBlob': IpcChannel<InboxAttachBlobReq, IpcResult<InboxAttachment>>;
  'inbox.rename': IpcChannel<InboxRenameReq, IpcResult<InboxAttachment>>;
  'inbox.list': IpcChannel<InboxListReq, IpcResult<InboxAttachment[]>>;
  'inbox.read': IpcChannel<InboxIdReq, IpcResult<InboxReadRes>>;
  'inbox.remove': IpcChannel<InboxIdReq, IpcResult<null>>;

  'ai.cancel': IpcChannel<AIStreamCancelReq, IpcResult<{ ok: boolean }>>;
  'ai.execution': IpcChannel<{ conversationId: string }, IpcResult<import('./ai-execution.js').AIExecutionSnapshot>>;
  'ai.ask': IpcChannel<AIAskReq, IpcResult<AIAskRes>>;
  'ai.steer': IpcChannel<{ conversationId: string; invocationId: string; prompt: string }, IpcResult<{ accepted: boolean }>>;
  'ai.health': IpcChannel<undefined, IpcResult<AIHealthRes>>;
  'ai.models': IpcChannel<undefined, IpcResult<AIModelsRes>>;
  'ai.getMemory': IpcChannel<AIGetMemoryReq, IpcResult<AIMemoryEntry[]>>;
  'ai.forgetMemory': IpcChannel<AIForgetMemoryReq, IpcResult<void>>;
  'ai.event': IpcChannel<{ event: AIStreamEvent }, IpcResult<void>>; // push main -> renderer
  // One-shot non-streaming tag recommendation for the tag-input popover.
  // Returns 0..limit tags (default 4) inferred from the task title (+ optional
  // body markdown). Caller passes `existingTags` so the prompt can steer away
  // from names already in use. Failure modes all collapse to `{tags: []}` —
  // this channel is advisory and must NEVER reject the popover render.
  'ai.suggestTags': IpcChannel<
    {
      title: string;
      body?: string;
      existingTags?: string[];
      limit?: number;
    },
    IpcResult<{ tags: string[] }>
  >;

  // ----- ai.conversation.* -----
  'ai.conversation.list': IpcChannel<AIConversationListReq, IpcResult<AIConversationListRes>>;
  'ai.conversation.create': IpcChannel<AIConversationCreateReq, IpcResult<AIConversationCreateRes>>;
  'ai.conversation.rename': IpcChannel<AIConversationRenameReq, IpcResult<AIConversationRenameRes>>;
  'ai.conversation.archive': IpcChannel<AIConversationArchiveReq, IpcResult<{ ok: boolean }>>;
  'ai.conversation.unarchive': IpcChannel<AIConversationUnarchiveReq, IpcResult<{ ok: boolean }>>;
  'ai.conversation.delete': IpcChannel<AIConversationDeleteReq, IpcResult<AIConversationDeleteRes>>;
  'ai.conversation.confirmDelete': IpcChannel<AIConversationConfirmDeleteReq, IpcResult<AIConversationConfirmDeleteRes>>;
  'ai.conversation.deleteMany': IpcChannel<AIConversationDeleteManyReq, IpcResult<AIConversationDeleteManyRes>>;
  'ai.conversation.confirmDeleteMany': IpcChannel<AIConversationConfirmDeleteManyReq, IpcResult<AIConversationConfirmDeleteManyRes>>;
  'ai.conversation.history': IpcChannel<AIConversationHistoryReq, IpcResult<AIConversationHistoryRes>>;

  'ai.permissionPreset.get': IpcChannel<AIPermissionPresetGetReq, IpcResult<AIPermissionPresetGetRes>>;
  'ai.permissionPreset.set': IpcChannel<AIPermissionPresetSetReq, IpcResult<AIPermissionPresetSetRes>>;
  'ai.permissionPreset.confirm': IpcChannel<AIPermissionPresetConfirmReq, IpcResult<AIPermissionPresetConfirmRes>>;

  'permission.prompt': IpcChannel<PermissionPromptReq, IpcResult<void>>;
  'permission.respond': IpcChannel<{ response: PermissionResponse }, IpcResult<void>>;

  'ai.userQuestion.answer': IpcChannel<UserQuestionAnswer, IpcResult<{ ok: true }>>;
  'ai.userApproval.answer': IpcChannel<UserApprovalAnswer, IpcResult<{ ok: true }>>;
  // OPENSPEC §ai-assistant Persistent and session tool grants. Grant
  // handlers internally resolve the pending waterfall to 'allowed-once'
  // AND persist the grant (always → settings; session → runtime Map),
  // so the renderer doesn't need a separate ai.userApproval.answer leg.
  'ai.userApproval.grantAlways': IpcChannel<
    { reqId: string; toolName: string },
    IpcResult<{ ok: true; reqId: string; persisted: true; settled: boolean }>
  >;
  'ai.userApproval.grantSession': IpcChannel<
    { reqId: string; toolName: string; conversationId: string },
    IpcResult<{ ok: true; reqId: string; persisted: false; settled: boolean }>
  >;
  'ai.tools.listGranted': IpcChannel<
    { conversationId?: string },
    IpcResult<{ always: string[]; session: string[] }>
  >;
  'ai.tools.revoke': IpcChannel<
    { toolName: string; scope: 'always' | 'session'; conversationId?: string },
    IpcResult<{ ok: true; revoked: boolean; scope: 'always' | 'session' }>
  >;

  // Type-only exports of the push-direction payloads so the renderer
  // can read the event bus payload shape without redeclaring it.
  // (The channels themselves are not IPC-registered — events are
  // delivered via the renderer-side `useAppEvent` hook.)

  'settings.get': IpcChannel<SettingsGetReq, IpcResult<SettingsGetRes>>;
  'settings.choosePptTemplate': IpcChannel<undefined, IpcResult<SettingsPptTemplateRes>>;
  'settings.clearPptTemplate': IpcChannel<undefined, IpcResult<SettingsPptTemplateRes>>;
  'settings.checkSandbox': IpcChannel<undefined, IpcResult<SandboxDiagnostic>>;
  'settings.pickSandboxDirectories': IpcChannel<undefined, IpcResult<string[]>>;
  'settings.set': IpcChannel<SettingsSetReq, IpcResult<SettingsGetRes>>;
  // Opens a native folder picker; on confirm, persists dataDir and relaunches.
  'settings.chooseDataDir': IpcChannel<undefined, IpcResult<SettingsChooseDataDirRes>>;

  // Tag catalog management. The v17 migration (packages/desktop/app/main/db/schema.ts)
  // hoisted the tag directory into the DB; these channels are the
  // user-facing surface for rename / merge / cleanup. Counts in `list`
  // are computed from the tasks' todo.json files + COUNT(DISTINCT) so
  // the renderer doesn't paginate the whole todo list to answer one
  // management question.
  'tag.list': IpcChannel<
    { activeOnly?: boolean },
    IpcResult<TagCatalogEntry[]>
  >;
  'tag.activeCatalog': IpcChannel<
    undefined,
    IpcResult<TagCatalogRow[]>
  >;
  'tag.rename': IpcChannel<
    { oldName: string; newName: string },
    IpcResult<void>
  >;
  'tag.create': IpcChannel<{ name: string; color: string }, IpcResult<void>>;
  'tag.recolor': IpcChannel<
    { name: string; color: string },
    IpcResult<void>
  >;
  'tag.merge': IpcChannel<
    { sources: string[]; target: string; newColor?: string },
    IpcResult<{ affectedTodoIds: string[] }>
  >;
  'tag.previewCleanup': IpcChannel<
    undefined,
    IpcResult<CleanupPreview>
  >;
  'tag.applyCleanup': IpcChannel<
    { actions: CleanupActions },
    IpcResult<CleanupApplyResult>
  >;
  'tag.reactivate': IpcChannel<
    { name: string },
    IpcResult<void>
  >;

  // Pop the native application menu at the cursor (title-bar 菜单 button).
  'app.popupMenu': IpcChannel<undefined, IpcResult<void>>;
  // Pop a single category's submenu (flat topbar buttons). `category` is one
  // of 文件/编辑/视图/窗口/帮助.
  'app.popupMenuCategory': IpcChannel<{ category: string }, IpcResult<void>>;

  'app.screenshot': IpcChannel<{ conversationId: string | null }, IpcResponse<'app.pickFile'>>;
  'screenshot.state': IpcChannel<undefined, IpcResult<ScreenshotState>>;
  'screenshot.finish': IpcChannel<{ rect?: CaptureRect }, IpcResult<void>>;
  'app.pickFile': IpcChannel<
    undefined,
    IpcResult<{
      canceled: boolean;
      path?: string;
      name?: string;
      mime?: string;
      size?: number;
    }>
  >;

  // Renderer → main: drop a Blob (e.g. pasted image from the central
  // Composer) into the AI composer inbox. The caller does the
  // FileReader.readAsDataURL round-trip; main decodes base64 → bytes and
  // writes the file under the inbox, returning the inbox-relative
  // absolute path + metadata. `conversationId` is the currently-active
  // AIPane conversation (sent via `todo-list:ai-conv-active`); pass
  // `null` for drafts — main parks the entry under the `draft` key and
  // relinks it once the AIPane publishes its real convId.
  'ai.attachment.importBlob': IpcChannel<
    {
      conversationId: string | null;
      name: string;
      mime: string;
      /** Full data URL: `data:<mime>;base64,<...>`. */
      dataUrl: string;
    },
    IpcResult<{
      path: string;
      name: string;
      mime: string;
      size: number;
    }>
  >;

  // Renderer → main: move a list of paths from the `draft` key in the
  // composer inbox index to a real conversationId key. Called by AIPane
  // on submit right after `app.pickFile`-produced attachments are about
  // to land in the prompt — the file bodies were already written when
  // the user picked them (path prefix is `c-draft-...`), but the index
  // entry must follow the real convId so `cleanupForConv(convId)` can
  // find and unlink them later. Idempotent: paths not in `draft` are
  // no-ops.
  'ai.attachment.relinkDraft': IpcChannel<
    {
      conversationId: string;
      paths: string[];
    },
    IpcResult<void>
  >;

  // User-menu actions (bottom-left chip): about dialog, check-for-update, quit.
  'app.action': IpcChannel<AppActionReq, IpcResult<void>>;

  // The OS username for the bottom-left user chip (so we don't hardcode a
  // preset identity). Returns the login name from os.userInfo().
  'app.osUser': IpcChannel<undefined, IpcResult<{ username: string | null }>>;

  // Renderer → main: the renderer pushes its "current focus" (what the user
  // is looking at right now — a task / document / drawing). The AI's
  // `app.currentContext` tool reads it so its answers are grounded in what
  // the user has open. Pass `null` to clear (e.g. leaving a task).
  'app.focus.set': IpcChannel<{ focus: AppFocus | null }, IpcResult<void>>;
  'app.focus.get': IpcChannel<undefined, IpcResult<AppFocus | null>>;

  // Open the task's on-disk document directory in the OS file manager.
  // Shows the folder containing the task's body markdown + versions + any
  // task-scoped attachments. No-op (with `not_found`) if the task has no
  // directory on disk yet.
  'app.openTaskDir': IpcChannel<{ todoId: string }, IpcResult<{ path: string }>>;

  // Open the app log directory in the OS file manager. The log file
  // (`todo-list.log`) lives at `<userData>/todo-list.log`; we open the
  // parent directory so the user can also see the SQLite DB, sessions
  // cache, and any rotated log siblings — all of which are useful to
  // attach to a bug report.
  'app.openLogDir': IpcChannel<undefined, IpcResult<{ path: string }>>;
  // Renderer → main: dim / restore the frameless titleBarOverlay so the
  // native min/max/close glyphs match a modal's dimmed client area. The
  // overlay is rendered by Chromium OUTSIDE the renderer's webContents, so
  // renderer-side CSS can't reach it — main must call setTitleBarOverlay()
  // when any modal opens / closes. Idempotent; safe to call repeatedly with
  // the same `dim` value.
  'app.setTitleBarOverlay': IpcChannel<{ dim: boolean }, IpcResult<void>>;

  'app.renderer.ready': IpcChannel<undefined, IpcResult<{ accepted: boolean }>>;

  // Snapshot query — returns the current startup state. Renderer calls this
  // once on boot BEFORE wiring the `app:startup` event listener to avoid
  // missing the transition that fires between page-load and listener-ready.
  // See packages/desktop/app/main/startup-state.ts for the source of truth.
  'app.startup.get': IpcChannel<undefined, IpcResult<StartupSnapshot>>;

  // Auto-updater (electron-updater). `status` is a sync read of the
  // latest known feed state (currentVersion + latestVersion +
  // downloaded); `check` triggers a user-initiated feed check and
  // returns the updated status; `install` calls quitAndInstall on
  // the next tick (the OS dialog / app-restart handoff is
  // platform-specific inside electron-updater).
  'app.updater.status': IpcChannel<undefined, IpcResult<UpdaterStatusRes>>;
  'app.updater.check': IpcChannel<undefined, IpcResult<UpdaterStatusRes>>;
  'app.updater.install': IpcChannel<undefined, IpcResult<void>>;
  /** UX-01 AI retry. Returns `{ accepted: boolean, reason?: 'not_failed' | 'already_in_flight' }`.
   *  Main guarantees single-flight: concurrent retries return `accepted: false`
   *  with `reason: 'already_in_flight'`. State transitions are pushed via
   *  `app:startup`; callers should subscribe and stop polling on receipt. */
  'app.startup.retry': IpcChannel<
    { component: 'ai' },
    IpcResult<{ accepted: boolean; reason?: 'not_failed' | 'already_in_flight' }>
  >;
  /** SEC-01 — toggle the JSON-RPC bridge. Returns the (possibly newly
   *  generated) capability token so the settings UI can display it
   *  once for the user to copy. Toggling requires a restart for the
   *  actual socket to start/stop — the handler records the intent;
   *  `packages/desktop/app/main/index.ts` reads it on next boot. */
  'app.sdkBridge.setEnabled': IpcChannel<
    { enabled: boolean },
    IpcResult<{ enabled: boolean; token: string | null }>
  >;
  /** SEC-01 — generate a fresh capability token. Always disables the
   *  bridge (rotation is usually paired with invalidating outstanding
   *  clients); the user re-enables to bring the bridge back up. */
  'app.sdkBridge.rotateToken': IpcChannel<undefined, IpcResult<{ token: string }>>;
  /** OBS-01 — export a redacted diagnostics bundle. The bundle is
   *  already stripped of api keys / tokens / absolute paths / emails
   *  before it leaves main; the renderer is expected to write it to
   *  a user-chosen path via `dialog.showSaveDialog`. `bundle` is the
   *  structured form for in-app display; `json` is the serialized
   *  form for the file. */
  'app.diagnostics.export': IpcChannel<
    undefined,
    IpcResult<{
      bundle: DiagnosticsBundle;
      json: string;
    }>
  >;
  /** OBS-01 — drive the OS Save dialog from main and write the bundle
   *  JSON to the chosen path. Returns the chosen path or null on
   *  cancel. The renderer is expected to call `app.diagnostics.export`
   *  first to obtain `json`, then pass it here. */
  'app.diagnostics.saveToFile': IpcChannel<
    { defaultName: string; json: string },
    IpcResult<{ path: string | null }>
  >;
  /** QUALITY-01 — run deterministic task-health rules and return
   *  the issue list. Pure read; does NOT mutate anything. The
   *  renderer is expected to call this after data changes
   *  (subscribe to `app:data-changed` and re-query). */
  'app.health.check': IpcChannel<
    undefined,
    IpcResult<{
      issues: HealthIssue[];
      checkedAt: number;
    }>
  >;

  'app.backup.create': IpcChannel<
    { destDir: string },
    IpcResult<BackupCreateRes>
  >;
  /** REL-01 MVP-1 — native folder picker for the backup destination.
   *  Returns the absolute path on confirm, or `{ canceled: true }` on
   *  dismiss. Separate from `settings.chooseDataDir` (which migrates
   *  the live data dir + restarts) so the backup flow stays
   *  side-effect-free. */
  'app.backup.chooseDest': IpcChannel<
    undefined,
    IpcResult<{ canceled: boolean; path?: string }>
  >;
}

export interface BackupCreateRes {
  /** Absolute path to the backup directory (a freshly-created subfolder
   *  under the user's chosen `destDir`). */
  path: string;
  /** Redacted manifest describing what was captured. Mirrors the on-disk
   *  `manifest.json` byte-for-byte so the renderer can show a summary
   *  without re-reading the file. */
  manifest: BackupManifest;
}

export interface BackupManifest {
  /** 数据布局版本。2.0 起没有数据库 —— 这个字段标记的是「备份里的数据
   *  出自哪一版布局」。Restore 会拒绝应用比运行中应用更新的布局
   *  （前向不兼容保护）。 */
  dataLayoutVersion: number;
  /** ISO timestamp at which the backup finished writing. */
  generatedAt: string;
  /** App version that wrote the backup. Informational. */
  appVersion: string;
  /** Basename of the source data directory only — the full absolute path
   *  is intentionally NOT included to avoid leaking the user's directory
   *  layout when a manifest is shared. */
  sourceDataDirName: string;
  counts: {
    todos: number;
    conversations: number;
    tags: number;
    inboxAttachments: number;
  };
  /** Which top-level subdirectories were copied. Each entry is the
   *  basename only (e.g. 'todos'), never an absolute path. */
  sections: {
    todos: boolean;
    /** 用户配置文件（config.json）—— 应用链接配置等用户配置住在里面。
     *  备份必须带上它，否则还原后配置全丢。 */
    config: boolean;
    aiSessions: false;
    /** AI 工作区里的对话（列表 + 记录）。1.1.0 起对话只住在这里。 */
    aiWorkspace: boolean;
  };
  /** Total bytes written per section. Sum = total backup size. */
  sizes: {
    todos: number;
    config: number;
    aiWorkspace: number;
    total: number;
  };
}

export interface StartupSnapshot {
  core: StartupComponentState;
  ai: StartupComponentState;
  /** 自进程启动到当前的总耗时 ms,渲染端展示「启动时间较长…」用。 */
  elapsedMs: number;
}

export type StartupPhase =
  | 'boot'
  | 'settings'
  | 'data-dir'
  | 'file-stores'
  | 'ipc'
  | 'window'
  | 'core-ready'
  | 'ai-loading'
  | 'ai-ready'
  | 'ai-failed';

export type StartupStatus = 'pending' | 'loading' | 'ready' | 'failed';

/** OBS-01 — redacted snapshot of the app + DB state for attaching to
 *  a bug report. The mirror lives here so the renderer can import it
 *  without reaching into `packages/desktop/app/main/` (which the web tsconfig doesn't
 *  include). Main builds an object that satisfies this interface. */
export interface DiagnosticsBundle {
  generatedAt: string;
  appVersion: string;
  system: {
    platform: string;
    arch: string;
    release: string;
    electron: string;
    node: string;
    chrome: string;
  };
  dataLayoutVersion: number;
  startup: StartupSnapshot;
  aiProvider: {
    name: string;
    customName: string | null;
    model: string;
    lastHeartbeatAt: number | null;
    monthlyCostUsd: number;
  };
  taskCounts: {
    total: number;
    byStatus: Partial<Record<string, number>>;
  };
  dataSizes: {
    todosBytes: number | null;
    /** AI 工作区里的对话（列表 + 记录）占用。1.1.0 起对话只住在这里。 */
    aiWorkspaceBytes: number | null;
  };
  sdkBridgeEnabled: boolean;
  recentLogs: string[];
}

/** QUALITY-01 — deterministic health issue kinds. Mirror of
 *  packages/desktop/app/main/health/rules.ts → HealthIssue; the web tsconfig doesn't
 *  include packages/desktop/app/main/ so we duplicate the union here. The two stay
 *  in sync via the `kind` literal — adding a kind requires a
 *  change in both files (and is intentionally not type-pinned
 *  because the rules module is the canonical source). */
export type HealthIssueKind =
  | 'long_doing_no_progress'
  | 'overdue'
  | 'blocked_no_reason'
  | 'parent_done_child_open'
  | 'progress_status_conflict'
  | 'today_overload';

export type HealthSeverity = 'info' | 'warn' | 'blocker';

export interface HealthIssue {
  kind: HealthIssueKind;
  severity: HealthSeverity;
  todoIds: string[];
  message: string;
  data?: Record<string, number | string>;
}

export interface StartupComponentState {
  status: StartupStatus;
  phase: StartupPhase;
  /** 阶段开始时间(epoch ms,主进程内部时钟)。 */
  startedAt: number;
  /** 进入当前 status 的时间,用于计算阶段耗时。 */
  statusAt: number;
  /** 人话错误,绝不包含原始堆栈 / 密钥 / 绝对路径。 */
  errorMessage?: string;
}

export interface UpdaterStatusRes {
  /** Current installed app version (`app.getVersion()`). */
  currentVersion: string;
  /** Latest version advertised by the feed, or null if not yet checked. */
  latestVersion: string | null;
  /** True once a newer version has been fully downloaded. */
  downloaded: boolean;
  /** True while an in-flight check is running. */
  checking: boolean;
  /** True when running in dev mode (`!app.isPackaged`) — auto-updater is a no-op. */
  devMode: boolean;
}

export interface AppFocus {
  kind: 'document' | 'drawing' | 'task';
  todoId: string;
  /** Set when kind === 'document'. Since schema v21 a document IS a file in
   *  the task directory, so its identity is the file name — not a DB row id. */
  documentFileName?: string;
  documentKind?: string;
  documentTitle?: string | null;
  /** Set when kind === 'drawing'. */
  drawingId?: string;
  drawingTitle?: string | null;
  /** Set when kind === 'task' (no specific doc/drawing selected). */
  taskTitle?: string | null;
}

export interface AppActionReq {
  action: 'about' | 'checkUpdate' | 'quit';
}

export type IpcChannelName = keyof IpcRegistry;
export type IpcRequest<C extends IpcChannelName> = IpcRegistry[C]['request'];
export type IpcResponse<C extends IpcChannelName> = IpcRegistry[C]['response'];
