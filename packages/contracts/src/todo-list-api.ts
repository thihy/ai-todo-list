// Renderer-side typed facade for the contextBridge `window.todoList` API.
import type { CaptureRect } from './screenshot.js';
import type { AIContextSnapshot } from './ai-context.js';
import type { ModelTokenLimits } from './model-token-limits.js';
import type { SandboxNetworkMode, ShellExecutionMode } from './shell-execution.js';

import type {
  IpcChannelName,
  IpcRequest,
  IpcResponse,
  StartupSnapshot,
  CleanupActions,
} from './ipc-schema.js';
import type {
  AIModel,
  AIProvider,
  AICustomProtocol,
  CustomProviderInput,
  CustomProviderView,
  AIStreamEvent,
  PermissionRequest,
  UserQuestionRequest,
  UserQuestionAnswer,
  UserQuestionItem,
  UserQuestionOption,
  UserQuestionAnswerItem,
  UserApprovalRequest,
  UserApprovalAnswer,
} from './ai-types.js';
import type {
  SearchFilters,
  SearchHit,
  SearchResultGroup,
  SearchResultKind,
  SearchScope,
  TaskSearchResult,
  Todo,
  TodoCreate,
  TodoFilter,
  TodoPatch,
  TodoStats,
} from './index.js';
import type { ProgressLogEntry } from './index.js';
import type { TaskFileEntry, TodoLink } from './index.js';
import type { DrawingMeta, DrawingScene } from './index.js';
import type {
  DrawingAppliedPayload,
  DrawingExportPayload,
  DrawingExportResult,
  DrawingApplyPayload,
  DrawingCanvasReadyPayload,
} from './index.js';
import type { TagDef } from './index.js';

// --- App events pushed from main ---

export type AppEvent = keyof AppEventMap;

/** Coarse-grained scope of a data mutation, so the renderer can re-fetch only
 *  the stores that actually changed (e.g. the AI's todo.create tool mutating
 *  the DB in the main process). */
export type DataScope = 'todos' | 'content' | 'drawings' | 'conversations' | 'tags' | 'automations';

export interface AppEventMap {
  'app:mind-map-canvas': import('./index.js').MindMapCanvasCommand;
  'pet:changed': Record<string, never>;
  'app:drawing-context': import('./index.js').DrawingContextRequest;
  'app:drawing-engine': import('./index.js').DrawingEngineCommand;
  'app:compact-interaction': { active: boolean; opacity: number; titleHovered: boolean };
  'app:todo-created': { id: string };
  'app:navigate': { route: string };
  'app:update-available': { version: string };
  'app:update-downloaded': { version: string };
  'app:toggle-ai': Record<string, never>;
  'app:data-changed': { scope: DataScope };
  'app:settings-changed': Record<string, never>;
  /** Fired by the main-process reminder scheduler (and by `app.popupMenu`
   *  "今天安排" items if any are added later) to open the in-app plan guide.
   *  Payload currently empty — the renderer recomputes todayStart + candidates
   *  on receipt, so a stale payload can never pin the user to yesterday. */
  'app:plan-guide': Record<string, never>;
  /** Startup state snapshot pushed whenever core / ai changes phase. The
   *  renderer calls `app.startup.get()` once before subscribing to make sure
   *  it doesn't miss a transition that already fired. */
  'app:startup': StartupSnapshot;
  /** Tag catalog mutation notification. `affectedTodoIds` is the list of
   *  todo ids whose tag set changed (rename / merge / cleanup may touch
   *  many tasks; other operations pass an empty list since they don't
   *  mutate the association table — only the catalog row's retired_at). */
  'app:tags-changed': { affectedTodoIds?: string[] };
  'app:document-window-state': {
    todoId: string;
    fileName: string;
    open: boolean;
  };
  /** main 让渲染进程把一批骨架元素追加到指定画布（B 版「看着 AI 画」）。
   *  渲染进程收到后必须用 convertToExcalidrawElements 转换、updateScene 应用，
   *  然后**显式落盘**并回执 drawing.applied —— 不要依赖 updateScene 触发
   *  onChange，那条路是否触发没有公开保证。 */
  'app:drawing-apply': DrawingApplyPayload;
  'app:drawing-export': DrawingExportPayload;
  'ai:stream': AIStreamEvent;
  'ai:context': { conversationId: string; context: AIContextSnapshot };
  'ai:permission-request': PermissionRequest;
  'ai:user-question-request': UserQuestionRequest;
  'ai:user-question-timeout': { reqId: string };
  'ai:user-question-cancelled': { reqId: string };
  'ai:user-approval-timeout': { reqId: string };
  'ai:user-approval-request': UserApprovalRequest;
  'ai:user-approval-cancelled': { reqId: string };
}

export interface InboxAttachArgs {
  id: string;
  filePath: string;
  mime: string;
}

export interface InboxAttachBlobArgs {
  todoId: string;
  dataUrl: string;
  filename: string;
  mime: string;
}

export interface InboxListArgs { todoId: string }
export interface InboxReadArgs { id: string }
export interface InboxRemoveArgs { id: string }
/** Rename an attachment. Main updates the companion `task_documents.title` row
 *  and rewrites every `![oldAlt](attachment://<id>)` in the task's progress /
 *  note_md documents so the inline image alt text stays in sync with the new
 *  attachment display name. Disk filename is left untouched on purpose — the
 *  `{ulid}-{filename}.{ext}` layout keeps backup / migrate / git paths stable,
 *  and the renderer only ever reads `inbox.read` (which strips the ulid
 *  prefix). */
export interface InboxRenameArgs { id: string; title: string }

export interface SettingsPatchArgs {
  calendarDay?: { date: string; mark: import('./renderer-api.js').CalendarDayMark | null };
  shellExecutionMode?: ShellExecutionMode;
  modelLimits?: Record<string, ModelTokenLimits>;
  aiEnterAction?: 'queue' | 'steer';
  sandboxWriteDirs?: string[];
  sandboxNetworkMode?: SandboxNetworkMode;
  skillDirs?: string[];
  provider?: AIProvider;
  apiKey?: string;
  model?: AIModel;
  streaming?: boolean;
  dataDir?: string;
  customProviders?: CustomProviderInput[];
  customProviderId?: string | null;
  /** User-authored instructions appended to the built-in AI system prompt. */
  systemPrompt?: string;
  /** User-Agent header for LLM provider requests. Empty = adapter default. */
  userAgent?: string;
  archiveAfterMinutes?: number;
  tags?: TagDef[];
  /** Daily reminder time for the 「今日待办」 push, format `HH:MM` (24h). */
  dailyPlanReminderTime?: string;
  dailyPlanReminderEnabled?: boolean;
  /** Last day the startup plan-guide was resolved (ISO `YYYY-MM-DD`,
   *  local time). Written by the guide modal after a confirm/skip. */
  lastPlanGuideDate?: string | null;
  /** Epoch-ms until which the guide and scheduled reminder stay muted. */
  snoozePlanGuideUntil?: number | null;
  /** Auto-updater master switch. Toggling this takes effect
   *  immediately (cancels / schedules the post-startup background
   *  check) and persists across restarts. */
  autoUpdate?: boolean;
  /** AI 助手「对话列表」未归档容量上限。0 = 不限；超过时新建后会
   *  自动物理删除最老的（按 updated_at ASC）。归档里的对话不受此
   *  限制。默认 100。设置 UI 在 Settings → 数据 → AI 对话保留数量。 */
  maxConversations?: number;
  /** Main 进程 logger 阈值。`debug` 输出所有 chunk / TTFB / abort 等
   *  诊断日志（用于 stop-stuck 排障）；默认 `info`。切换后立即生效，
   *  无需重启。 */
  logLevel?: 'debug' | 'info' | 'warn' | 'error';
}

// --- TodoListApi ---

export interface TodoListApi {
  pet: {
    snapshot(): Promise<IpcResponse<'pet.snapshot'>>;
    configure(input: IpcRequest<'pet.configure'>): Promise<IpcResponse<'pet.configure'>>;
    send(input: IpcRequest<'pet.send'>): Promise<IpcResponse<'pet.send'>>;
    work(input: IpcRequest<'pet.work'>): Promise<IpcResponse<'pet.work'>>;
    stop(): Promise<IpcResponse<'pet.stop'>>;
    hit(hit: boolean): Promise<IpcResponse<'pet.hit'>>;
    drag(active: boolean): Promise<IpcResponse<'pet.desktop.drag'>>;
    animation(input: IpcRequest<'pet.desktop.animation'>): Promise<IpcResponse<'pet.desktop.animation'>>;
  };
  skill: {
    list(): Promise<IpcResponse<'skill.list'>>;
    install(source?: string): Promise<IpcResponse<'skill.install'>>;
    installBundled(name: string): Promise<IpcResponse<'skill.installBundled'>>;
    commands(conversationId?: string): Promise<IpcResponse<'ai.commands'>>;
  };
  automation: {
    list(): Promise<IpcResponse<'automation.list'>>;
    save(input: import('./index.js').AutomationInput, id?: string): Promise<IpcResponse<'automation.save'>>;
    remove(id: string): Promise<IpcResponse<'automation.remove'>>;
    run(id: string): Promise<IpcResponse<'automation.run'>>;
  };
  todo: {
    list(filter: TodoFilter): Promise<IpcResponse<'todo.list'>>;
    get(id: string): Promise<IpcResponse<'todo.get'>>;
    create(input: TodoCreate): Promise<IpcResponse<'todo.create'>>;
    update(id: string, patch: TodoPatch): Promise<IpcResponse<'todo.update'>>;
    pinnedWork(): Promise<IpcResponse<'todo.work.pinned'>>;
    work(id: string, command: import('./index.js').TaskWorkCommand): Promise<IpcResponse<'todo.work.command'>>;
    delete(id: string): Promise<IpcResponse<'todo.delete'>>;
    restore(id: string): Promise<IpcResponse<'todo.restore'>>;
    move(id: string, parentId: string | null, beforeId?: string | null): Promise<IpcResponse<'todo.move'>>;
    batchUpdate(ids: string[], patch: TodoPatch): Promise<IpcResponse<'todo.batchUpdate'>>;
    search(q: string, limit?: number, filters?: SearchFilters): Promise<IpcResponse<'todo.search'>>;
    stats(windowDays?: number): Promise<IpcResponse<'todo.stats'>>;
    /** Persist the task's currently-selected document tab so it survives
     *  app restart. `tabId` is the renderer's composite id (`d:<docId>` /
     *  `g:<drawingId>`); pass null to clear. Does NOT bump updated_at. */
    setSelectedDoc(todoId: string, tabId: string | null): Promise<IpcResponse<'todo.setSelectedDoc'>>;
  };
  content: {
    readBody(id: string): Promise<IpcResponse<'content.readBody'>>;
    writeBody(
      id: string,
      markdown: string,
      expectVersion?: number,
    ): Promise<IpcResponse<'content.writeBody'>>;
    history(id: string): Promise<IpcResponse<'content.history'>>;
    /** Restore the progress document to a commit SHA from the git history. */
    restoreVersion(id: string, sha: string): Promise<IpcResponse<'content.restoreVersion'>>;
    /** Git-backed save history — Git 是正文历史的唯一来源。
     *  `available: false` on the response means git isn't on PATH — the
     *  editor then hides the History button. */
    gitHistory(id: string): Promise<IpcResponse<'content.gitHistory'>>;
    /** Restore the working-tree markdown file to a given git commit SHA. */
    gitRestore(id: string, sha: string): Promise<IpcResponse<'content.gitRestore'>>;
  };
  progress: {
    /** Record a progress entry: sets the percent + appends an audit-log row
     *  with an optional one-line note. Returns the new entry + refreshed todo. */
    log(todoId: string, percent: number, note?: string): Promise<IpcResponse<'progress.log'>>;
    /** Audit timeline for a task, newest-first. */
    list(todoId: string): Promise<IpcResponse<'progress.list'>>;
    /** Update the note on an existing progress timeline entry (click-to-edit the
     *  latest progress description). Returns the updated entry or null. */
    updateNote(entryId: string, note: string | null): Promise<IpcResponse<'progress.updateNote'>>;
  };
  document: {
    versionList(req: IpcRequest<'document.versionList'>): Promise<IpcResponse<'document.versionList'>>;
    versionRead(req: IpcRequest<'document.versionRead'>): Promise<IpcResponse<'document.versionRead'>>;
    versionCreate(req: IpcRequest<'document.versionCreate'>): Promise<IpcResponse<'document.versionCreate'>>;
    versionSuggestDescription(req: IpcRequest<'document.versionSuggestDescription'>): Promise<IpcResponse<'document.versionSuggestDescription'>>;
    mindMapSuggest(req: IpcRequest<'document.mindMapSuggest'>): Promise<IpcResponse<'document.mindMapSuggest'>>;
    mindMapCanvasRegister(req: IpcRequest<'document.mindMapCanvasRegister'>): Promise<IpcResponse<'document.mindMapCanvasRegister'>>;
    mindMapCanvasResponse(req: IpcRequest<'document.mindMapCanvasResponse'>): Promise<IpcResponse<'document.mindMapCanvasResponse'>>;
    import(
      todoId: string,
      paths?: string[],
      importOptions?: Record<string, boolean> | boolean,
    ): Promise<IpcResponse<'document.import'>>;
    pathsForFiles(files: File[]): string[];
    /** A task's documents, derived from its directory on disk (progress /
     *  note_md / drawing). Ensures progress.md exists before listing. */
    list(todoId: string): Promise<IpcResponse<'document.list'>>;
    /** Create a new Markdown document. Main allocates a collision-free file
     *  name and returns the entry that landed on disk, so the returned
     *  `label` always equals `fileName` minus its extension. */
    create(req: { todoId: string; title?: string | null; kind?: string }): Promise<IpcResponse<'document.create'>>;
    /** Clear the scan cache and re-read the directory — picks up files the
     *  user added / removed outside the app. */
    refresh(todoId: string): Promise<IpcResponse<'document.refresh'>>;
    /** Read the current local file with a content fingerprint for optimistic concurrency. */
    read(todoId: string, fileName: string): Promise<IpcResponse<'document.read'>>;
    openOffice(todoId: string, fileName: string): Promise<IpcResponse<'document.openOffice'>>;
    closeOffice(): Promise<IpcResponse<'document.closeOffice'>>;
    write(
      todoId: string,
      fileName: string,
      content: string,
      expectVersion?: number,
    ): Promise<IpcResponse<'document.write'>>;
    /** Move the document's file to the new label's name. Returns the name that
     *  actually landed (`架构` → `架构_1` when taken). progress.md never moves. */
    rename(todoId: string, fileName: string, title: string): Promise<IpcResponse<'document.rename'>>;
    /** Delete a document by unlinking its file from the task directory. */
    remove(todoId: string, fileName: string): Promise<IpcResponse<'document.remove'>>;
  };
  documentWindow: {
    open(input: IpcRequest<'documentWindow.open'>): Promise<IpcResponse<'documentWindow.open'>>;
    status(input: IpcRequest<'documentWindow.status'>): Promise<IpcResponse<'documentWindow.status'>>;
    context(): Promise<IpcResponse<'documentWindow.context'>>;
    close(): Promise<IpcResponse<'documentWindow.close'>>;
  };
  drawing: {
    list(todoId: string): Promise<IpcResponse<'drawing.list'>>;
    read(id: string): Promise<IpcResponse<'drawing.read'>>;
    save(
      todoId: string,
      scene: DrawingScene,
      id?: string,
      title?: string,
    ): Promise<IpcResponse<'drawing.save'>>;
    delete(id: string): Promise<IpcResponse<'drawing.delete'>>;
    rename(id: string, title: string): Promise<IpcResponse<'drawing.rename'>>;
    setThumb(id: string, dataUrl: string): Promise<IpcResponse<'drawing.setThumb'>>;
    /** 画布挂载完成、拿到 Excalidraw imperative API 后上报一次。main 靠这个
     *  判断「能不能现在把 AI 的绘制送进去」；不报就永远收不到 apply。 */
    canvasReady(payload: DrawingCanvasReadyPayload): Promise<IpcResponse<'drawing.canvasReady'>>;
    /** 画布卸载时上报。main 据此把它从在世集合里摘掉，下次绘制会重新导航。 */
    canvasGone(drawingId: string): Promise<IpcResponse<'drawing.canvasGone'>>;
    /** apply 执行完毕后回执。必须真的落盘之后再回 —— main 的工具返回给模型
     *  的 ok 依赖这个回执。 */
    applied(payload: DrawingAppliedPayload): Promise<IpcResponse<'drawing.applied'>>;
    exported(payload: DrawingExportResult): Promise<IpcResponse<'drawing.exported'>>;
    contextResult(payload: import('./index.js').DrawingContextResult): Promise<IpcResponse<'drawing.contextResult'>>;
    engineResult(payload: import('./index.js').DrawingEngineResult): Promise<IpcResponse<'drawing.engineResult'>>;
    export(id: string): Promise<IpcResponse<'drawing.export'>>;
  };
  link: {
    pickFile(kind?: import('./index.js').LocalLinkKind): Promise<IpcResponse<'link.pickFile'>>;
    openLocal(id: string, action: 'open' | 'reveal'): Promise<IpcResponse<'link.openLocal'>>;
    openWeb(url: string): Promise<IpcResponse<'link.openWeb'>>;
    /** A task's saved links. Links live in their own table — they have no
     *  file, so they can't be derived from the task directory the way a
     *  document is. */
    list(todoId: string): Promise<IpcResponse<'link.list'>>;
    add(req: import('./ipc-schema.js').LinkAddReq): Promise<
      IpcResponse<'link.add'>
    >;
    remove(id: string): Promise<IpcResponse<'link.remove'>>;
    update(req: IpcRequest<'link.update'>): Promise<IpcResponse<'link.update'>>;
    openApp(id: string): Promise<IpcResponse<'link.openApp'>>;
    /** Fetch a URL's page metadata (<title> + meta/og:description) from the
     *  main process (the renderer can't due to CORS). Best-effort: on failure
     *  returns empty strings, never rejects — the caller falls back to blank
     *  editable fields. */
    fetchMeta(url: string): Promise<IpcResponse<'link.fetchMeta'>>;
  };
  appLink: {
    list(): Promise<IpcResponse<'appLink.list'>>;
    save(application: import('./app-links.js').LinkApplication): Promise<IpcResponse<'appLink.save'>>;
    remove(id: string): Promise<IpcResponse<'appLink.remove'>>;
    pin(id: string, pinned: boolean): Promise<IpcResponse<'appLink.pin'>>;
    discover(): Promise<IpcResponse<'appLink.discover'>>;
    extractIcon(req: IpcRequest<'appLink.extractIcon'>): Promise<IpcResponse<'appLink.extractIcon'>>;
    listInstalledApplications(): Promise<IpcResponse<'appLink.listInstalledApplications'>>;
    import(): Promise<IpcResponse<'appLink.import'>>;
    export(id: string): Promise<IpcResponse<'appLink.export'>>;
    test(req: IpcRequest<'appLink.test'>): Promise<IpcResponse<'appLink.test'>>;
  };
  inbox: {
    attach(args: InboxAttachArgs): Promise<IpcResponse<'inbox.attach'>>;
    attachBlob(args: InboxAttachBlobArgs): Promise<IpcResponse<'inbox.attachBlob'>>;
    rename(args: InboxRenameArgs): Promise<IpcResponse<'inbox.rename'>>;
    list(args: InboxListArgs): Promise<IpcResponse<'inbox.list'>>;
    read(args: InboxReadArgs): Promise<IpcResponse<'inbox.read'>>;
    remove(args: InboxRemoveArgs): Promise<IpcResponse<'inbox.remove'>>;
  };
  settings: {
    choosePptTemplate(): Promise<IpcResponse<'settings.choosePptTemplate'>>;
    clearPptTemplate(): Promise<IpcResponse<'settings.clearPptTemplate'>>;
    checkSandbox(): Promise<IpcResponse<'settings.checkSandbox'>>;
    pickSandboxDirectories(): Promise<IpcResponse<'settings.pickSandboxDirectories'>>;
    get(): Promise<IpcResponse<'settings.get'>>;
    set(patch: SettingsPatchArgs): Promise<IpcResponse<'settings.set'>>;
    chooseDataDir(): Promise<IpcResponse<'settings.chooseDataDir'>>;
  };
  app: {
    pluginPackages(request: IpcRequest<'app.pluginPackages'>): Promise<IpcResponse<'app.pluginPackages'>>;
    compact(enabled: boolean, todoId?: string): Promise<IpcResponse<'app.compact'>>;
    compactSize(count: number): Promise<IpcResponse<'app.compactSize'>>;
    compactConfigure(patch: { enabled?: boolean; opacity?: number; alwaysOnTop?: boolean }): Promise<IpcResponse<'app.compactConfigure'>>;
    compactMenu(): Promise<IpcResponse<'app.compactMenu'>>;
    compactTaskMenu(todoId: string, anchor?: { x: number; y: number }): Promise<IpcResponse<'app.compactTaskMenu'>>;
    compactProgress(todoId: string): Promise<IpcResponse<'app.compactProgress'>>;
    /** Pop the native application menu at the cursor (title-bar 菜单 button). */
    popupMenu(): Promise<IpcResponse<'app.popupMenu'>>;
    /** Pop a single category's submenu (flat topbar buttons). */
    popupMenuCategory(category: '文件' | '编辑' | '视图' | '窗口' | '帮助'): Promise<IpcResponse<'app.popupMenuCategory'>>;

    pickFile(): Promise<IpcResponse<'app.pickFile'>>;
    screenshot(args: { conversationId: string | null }): Promise<IpcResponse<'app.screenshot'>>;
    /**
     * Drop a renderer-side Blob (e.g. pasted image) into the AI composer
     * inbox. Caller has already encoded it to a `data:` URL; main decodes
     * the base64 payload and writes the bytes to disk, returning the same
     * `{ path, name, mime, size }` shape as `pickFile`. `conversationId` is
     * the currently-active AIPane conversation (sent via
     * `todo-list:ai-conv-active`); pass `null` for drafts.
     */
    importBlob(args: {
      conversationId: string | null;
      name: string;
      mime: string;
      dataUrl: string;
    }): Promise<IpcResponse<'ai.attachment.importBlob'>>;
    /**
     * Move paths from the `draft` index key to a real conversationId key.
     * Called by AIPane on submit right after `pickFile`-produced
     * attachments are about to land in the prompt. Idempotent.
     */
    relinkDraft(args: {
      conversationId: string;
      paths: string[];
    }): Promise<IpcResponse<'ai.attachment.relinkDraft'>>;
    /** User-menu actions (bottom-left chip). */
    action(a: 'about' | 'checkUpdate' | 'quit'): Promise<IpcResponse<'app.action'>>;
    /** OS username for the bottom-left chip (no hardcoded preset identity). */
    osUser(): Promise<IpcResponse<'app.osUser'>>;
    /** Renderer → main: tell main what's currently focused so the AI can
     *  ground its answers via `app.currentContext`. Pass `null` to clear. */
    setFocus(focus: AppFocus | null): Promise<IpcResponse<'app.focus.set'>>;
    /** Renderer → main: read the current focus (used for sync after a reload
     *  or for cross-window context). */
    getFocus(): Promise<IpcResponse<'app.focus.get'>>;
    /** Open the task's on-disk documents directory in the OS file manager. */
    openTaskDir(todoId: string): Promise<IpcResponse<'app.openTaskDir'>>;
    /** Open the app log directory (userData — the parent of todo-list.log)
     *  in the OS file manager. Useful for grabbing the log file before
     *  filing a bug report. */
    openLogDir(): Promise<IpcResponse<'app.openLogDir'>>;
    /** Dim / restore the frameless titleBarOverlay so the native min/max/close
     *  glyphs blend with a modal backdrop. See ipc-schema.ts. */
    setTitleBarOverlay(opts: { dim: boolean }): Promise<IpcResponse<'app.setTitleBarOverlay'>>;
    /** Snapshot query — current core + ai startup state. Renderer MUST call
     *  this once before subscribing to `app:startup` so it doesn't miss a
     *  ready transition that fired between page-load and listener-ready. */
    startupGet(): Promise<IpcResponse<'app.startup.get'>>;
    /** UX-01 in-session retry. Returns `{ accepted, reason? }` — when
     *  `accepted: false`, the caller should NOT change its UI state
     *  because main rejected the retry (component already in a non-failed
     *  state, or another retry is in flight). State transitions still
     *  arrive via `app:startup` events. */
    startupRetry(component: 'ai'): Promise<IpcResponse<'app.startup.retry'>>;
    /** SEC-01 — enable / disable the JSON-RPC bridge. When enabling,
     *  main auto-generates a capability token (if none exists) and
     *  returns it in `data.token`. The user MUST copy it before
     *  dismissing the dialog — it's the auth material their scripts
     *  present on the first line of each request. Toggling takes effect
     *  on the next app launch; the settings UI surfaces a hint. */
    sdkBridgeSetEnabled(enabled: boolean): Promise<IpcResponse<'app.sdkBridge.setEnabled'>>;
    /** SEC-01 — generate a fresh capability token. Always disables the
     *  bridge (rotation usually means "invalidate outstanding clients");
     *  the user re-enables it via `sdkBridgeSetEnabled(true)`. Returns
     *  the new token exactly once. */
    sdkBridgeRotateToken(): Promise<IpcResponse<'app.sdkBridge.rotateToken'>>;
    /** OBS-01 — build a redacted diagnostics bundle and return both the
     *  structured form (`bundle`) and the JSON-serialized form
     *  (`json`). The renderer is expected to write `json` to a
     *  user-chosen file via `dialog.showSaveDialog`. The bundle is
     *  redacted in main; never logs / writes the unredacted form. */
    diagnosticsExport(): Promise<IpcResponse<'app.diagnostics.export'>>;
    /** OBS-01 — open the OS Save dialog and write `json` to the
     *  chosen path. Returns the absolute path on success, or `null`
     *  if the user cancelled. */
    diagnosticsSaveToFile(defaultName: string, json: string): Promise<IpcResponse<'app.diagnostics.saveToFile'>>;
    /** QUALITY-01 — run deterministic task-health rules. Pure
     *  read; does NOT mutate anything. Returns a sorted list of
     *  issues + the wall-clock time the check ran. */
    healthCheck(): Promise<IpcResponse<'app.health.check'>>;

    backupCreate(destDir: string): Promise<IpcResponse<'app.backup.create'>>;
    /** REL-01 MVP-1 — open the OS folder picker for the backup
     *  destination. Returns `{ canceled: true }` if the user dismisses
     *  the dialog; otherwise `{ canceled: false, path: <abs> }`. */
    backupChooseDest(): Promise<IpcResponse<'app.backup.chooseDest'>>;

    rendererReady(): Promise<IpcResponse<'app.renderer.ready'>>;
    /** Auto-updater (electron-updater → GitCode releases feed).
     *  See packages/desktop/app/main/updates/updater.ts. dev mode returns
     *  `devMode: true` so the renderer can disable the button. */
    updaterStatus(): Promise<IpcResponse<'app.updater.status'>>;
    updaterCheck(): Promise<IpcResponse<'app.updater.check'>>;
    updaterInstall(): Promise<IpcResponse<'app.updater.install'>>;
  };
  ai: {
    steer(req: { conversationId: string; invocationId: string; prompt: string }): Promise<IpcResponse<'ai.steer'>>;
    health(): Promise<IpcResponse<'ai.health'>>;
    models(): Promise<IpcResponse<'ai.models'>>;
    /** Cancel the in-flight turn on a conversation. The renderer should pass
     *  the same conversationId it used for ai.ask; invocationId is optional
     *  for diagnostics. */
    cancel(conversationId: string, invocationId?: string): Promise<IpcResponse<'ai.cancel'>>;
    execution(conversationId: string): Promise<IpcResponse<'ai.execution'>>;

    ask(req: {
      retryGroupId?: string;
      prompt: string;
      conversationId: string;
      model?: AIModel;
      tools?: string[];
      invocationId?: string;
      history?: { role: 'user' | 'assistant'; content: string }[];
      /** Explicit user intent. `'create-task'` flips main into the
       *  create-task envelope path; absent / `'chat'` keeps the request
       *  as a normal chat turn. See src/shared/task-creation.ts. */
      intent?: 'chat' | 'create-task';
    }): Promise<IpcResponse<'ai.ask'>>;
    /** Fire-and-forget tag recommendation for the TagInput popover. Advisory
     *  only — failure paths collapse to `{tags: []}` so the popover is never
     *  blocked on the AI. See packages/desktop/app/main/ipc/ai-handlers.ts
     *  for the actual implementation (5s timeout, default limit 4 / max 8,
     *  existingTags steering). */
    suggestTags(req: {
      title: string;
      body?: string;
      existingTags?: string[];
      limit?: number;
    }): Promise<IpcResponse<'ai.suggestTags'>>;
  };
  /**
   * Conversation control. Each conversation is an independent AI thread the
   * user owns — list / create / rename / archive / delete, plus a history
   * endpoint that loads the persisted event log (decoded from JSONL) for
   * the AIPane to render prior turns when switching back to a thread.
   */
  conversation: {
    list(opts?: { includeArchived?: boolean; limit?: number; offset?: number }): Promise<IpcResponse<'ai.conversation.list'>>;
    create(input?: IpcRequest<'ai.conversation.create'>): Promise<IpcResponse<'ai.conversation.create'>>;
    rename(id: string, title: string): Promise<IpcResponse<'ai.conversation.rename'>>;
    archive(id: string): Promise<IpcResponse<'ai.conversation.archive'>>;
    unarchive(id: string): Promise<IpcResponse<'ai.conversation.unarchive'>>;
    delete(id: string): Promise<IpcResponse<'ai.conversation.delete'>>;
    /** L3-F: themed delete confirmation. Returns whether the user confirmed.
     *  Replaces window.confirm() — native dialog respects the OS theme. */
    confirmDelete(id: string, title: string): Promise<IpcResponse<'ai.conversation.confirmDelete'>>;
    /** 批量硬删：删除多行 + 各自的 JSONL 日志。返回实际删除的 DB 行数
     *  （≤ ids.length）。上限 200（main 夹紧）。 */
    deleteMany(ids: string[]): Promise<IpcResponse<'ai.conversation.deleteMany'>>;
    /** 批量删除的主题化 confirm：一次弹窗搞定多行。titles 可选；
     *  传前几个标题进 detail 做示例展示。 */
    confirmDeleteMany(count: number, titles?: string[]): Promise<IpcResponse<'ai.conversation.confirmDeleteMany'>>;
    /** Load decoded history turns from the persistence backend. */
    history(id: string): Promise<IpcResponse<'ai.conversation.history'>>;
  };
  // Tag catalog (DB-backed since v17). list() returns the full catalog
  // (active + retired) with usage counts; activeCatalog() returns just
  // the active rows for the autocomplete popover. rename / merge /
  // previewCleanup / applyCleanup / reactivate are the management UI
  // surface. Every mutation broadcasts `app:tags-changed` with the
  // affected todo ids so the renderer can refresh in place.
  tag: {
    list(opts?: { activeOnly?: boolean }): Promise<IpcResponse<'tag.list'>>;
    activeCatalog(): Promise<IpcResponse<'tag.activeCatalog'>>;
    rename(oldName: string, newName: string): Promise<IpcResponse<'tag.rename'>>;
    create(name: string, color: string): Promise<IpcResponse<'tag.create'>>;
    recolor(name: string, color: string): Promise<IpcResponse<'tag.recolor'>>;
    merge(sources: string[], target: string, newColor?: string): Promise<IpcResponse<'tag.merge'>>;
    previewCleanup(): Promise<IpcResponse<'tag.previewCleanup'>>;
    applyCleanup(actions: CleanupActions): Promise<IpcResponse<'tag.applyCleanup'>>;
    reactivate(name: string): Promise<IpcResponse<'tag.reactivate'>>;
  };

  aiUserQuestion: {
    answer(reqId: string, answers: UserQuestionAnswerItem[]): Promise<IpcResponse<'ai.userQuestion.answer'>>;
  };
  aiUserApproval: {
    answer(reqId: string, decision: 'allow-once' | 'reject'): Promise<IpcResponse<'ai.userApproval.answer'>>;
    grantAlways(req: { reqId: string; toolName: string }): Promise<IpcResponse<'ai.userApproval.grantAlways'>>;
    grantSession(req: { reqId: string; toolName: string; conversationId: string }): Promise<IpcResponse<'ai.userApproval.grantSession'>>;
  };
  /** AI tool-grant introspection / revocation (OPENSPEC §ai-assistant
   *  Persistent and session tool grants). listGranted reports the union of
   *  always-allowed + currently-session-allowed; revoke drops an entry
   *  from the corresponding table. */
  aiTools: {
    listGranted(req: { conversationId?: string }): Promise<IpcResponse<'ai.tools.listGranted'>>;
    revoke(req: { toolName: string; scope: 'always' | 'session'; conversationId?: string }): Promise<IpcResponse<'ai.tools.revoke'>>;
  };

  aiPermissionPreset: {
    /** 省略 conversationId = draft 新对话（行还没建），只回选项表。 */
    get(req?: { conversationId?: string }): Promise<IpcResponse<'ai.permissionPreset.get'>>;
    set(req: { conversationId: string; preset: string }): Promise<IpcResponse<'ai.permissionPreset.set'>>;
    /** danger-full-access 的二次确认（原生 dialog，跟随系统主题）。 */
    confirm(req: { preset: string }): Promise<IpcResponse<'ai.permissionPreset.confirm'>>;
  };
  on<E extends AppEvent>(event: E, cb: (payload: AppEventMap[E]) => void): () => void;
  screenshot: {
    state(): Promise<IpcResponse<'screenshot.state'>>;
    finish(args: { rect?: CaptureRect }): Promise<IpcResponse<'screenshot.finish'>>;
  };
}

export interface AppFocus {
  kind: 'document' | 'drawing' | 'task';
  todoId: string;
  /** Set when kind === 'document'. Since schema v21 a document IS a file in
   *  the task directory, so its identity is the file name — not a DB row id. */
  documentFileName?: string;
  documentKind?: string;
  documentTitle?: string | null;
  drawingId?: string;
  drawingTitle?: string | null;
  taskTitle?: string | null;
}

// Re-exports for renderer convenience.
export type { SearchFilters, SearchHit, SearchResultGroup, SearchResultKind, SearchScope, TaskSearchResult, Todo, TodoCreate, TodoPatch, TodoFilter, TodoStats };
export type { ProgressLogEntry };
export type { TaskFileEntry, TodoLink };
export type { DrawingMeta, DrawingScene };
export type { AIModel, AIProvider, AICustomProtocol, CustomProviderInput, CustomProviderView, AIStreamEvent, PermissionRequest, UserQuestionRequest, UserQuestionAnswer, UserQuestionItem, UserQuestionOption, UserQuestionAnswerItem, UserApprovalRequest, UserApprovalAnswer };
export type { IpcChannelName, IpcRequest, IpcResponse };
