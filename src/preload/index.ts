// preload/index.ts — single context bridge.
// Renderer accesses everything via window.todoList.* (see shared/todo-list-api.ts).
// Sandboxed: no direct Node, no ipcRenderer without allowlisting.

import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import { isKnownChannel } from '../shared/channels';
import type {
  IpcChannelName,
  IpcRequest,
  IpcResponse,
} from '../shared/ipc-schema';
import type {
  AppEvent,
  AppEventMap,
  TodoListApi,
  CaptureSubmitArgs,
  InboxAttachArgs,
  InboxAttachBlobArgs,
  InboxListArgs,
  InboxReadArgs,
  InboxRemoveArgs,
  InboxRenameArgs,
  SettingsPatchArgs,
} from '../shared/todo-list-api';

// Cached at module load: list of channels whose response is a `void` (none for now).
// Each call passes channel + payload; renderer never sees ipcRenderer directly.

function invoke<C extends IpcChannelName>(
  channel: C,
  req: IpcRequest<C>,
): Promise<IpcResponse<C>> {
  if (!isKnownChannel(channel)) {
    return Promise.resolve({
      ok: false,
      code: 'unknown_channel',
      message: `Unknown channel: ${channel}`,
    } as IpcResponse<C>);
  }
  return ipcRenderer.invoke('__todo_router__', channel, req);
}

// Channel-list listeners: map event name to renderer-side listener.
// Each `app:*` event coming from main is re-emitted on window.todoList.on*.
const APP_EVENTS: AppEvent[] = [
  'pet:changed',
  'app:compact-interaction',
  'app:todo-created',
  'app:navigate',
  'app:update-available',
  'app:update-downloaded',
  'app:toggle-ai',
  'app:data-changed',
  'app:settings-changed',
  'app:plan-guide',
  // Startup state push — fired whenever main's core / ai component changes
  // phase. Renderer reads `startupGet()` first to avoid missing the initial
  // transition (see src/main/startup-state.ts for the contract).
  'app:startup',
  // Tag catalog changes (DB-backed since v17). Renderer hooks that
  // read tag.* state should re-fetch on this event; affectedTodoIds
  // narrows the refresh to the tasks whose tag list actually moved.
  'app:tags-changed',
  // AI 绘图（B 版）：main 把算好的骨架元素推过来，渲染进程用 Excalidraw
  // 官方 convertToExcalidrawElements 转换后 updateScene 应用。
  'app:drawing-apply',
  'app:drawing-export',
  'app:drawing-context',
  'app:drawing-engine',
  'ai:stream',
  'ai:context',
  'ai:permission-request',

  'ai:user-question-request',
  'ai:user-question-timeout',
  'ai:user-question-cancelled',
  'ai:user-approval-timeout',
  'ai:user-approval-request',
  'ai:user-approval-cancelled',
];

function onAppEvent<E extends AppEvent>(
  event: E,
  cb: (payload: AppEventMap[E]) => void,
): () => void {
  const listener = (_e: IpcRendererEvent, payload: AppEventMap[E]) => cb(payload);
  ipcRenderer.on(event, listener);
  return () => ipcRenderer.removeListener(event, listener);
}

const api: TodoListApi = {
  pet: {
    snapshot: () => invoke('pet.snapshot', undefined),
    configure: input => invoke('pet.configure', input),
    send: input => invoke('pet.send', input),
    work: input => invoke('pet.work', input),
    stop: () => invoke('pet.stop', undefined),
    hit: hit => invoke('pet.hit', { hit }),
    drag: active => invoke('pet.desktop.drag', { active }),
    animation: input => invoke('pet.desktop.animation', input),
  },
  skill: {
    list: () => invoke('skill.list', undefined),
    install: (source) => invoke('skill.install', { source }),
    commands: (conversationId) => invoke('ai.commands', { conversationId }),
  },
  automation: {
    list: () => invoke('automation.list', undefined),
    save: (input, id) => invoke('automation.save', { input, id }),
    remove: (id) => invoke('automation.remove', { id }),
    run: (id) => invoke('automation.run', { id }),
  },
  todo: {
    list: (filter) => invoke('todo.list', { filter }),
    get: (id) => invoke('todo.get', { id }),
    create: (input) => invoke('todo.create', { input }),
    update: (id, patch) => invoke('todo.update', { id, patch }),
    delete: (id) => invoke('todo.delete', { id }),
    restore: (id) => invoke('todo.restore', { id }),
    batchUpdate: (ids, patch) => invoke('todo.batchUpdate', { ids, patch }),
    search: (q, limit) => invoke('todo.search', { query: q, limit }),
    stats: (windowDays) => invoke('todo.stats', { windowDays }),
    setSelectedDoc: (todoId, tabId) => invoke('todo.setSelectedDoc', { todoId, tabId }),
  },
  content: {
    readBody: (id) => invoke('content.readBody', { id }),
    writeBody: (id, markdown, expectVersion) =>
      invoke('content.writeBody', { id, markdown, expectVersion }),
    history: (id) => invoke('content.history', { id }),
    restoreVersion: (id, sha) =>
      invoke('content.restoreVersion', { id, sha }),
    gitHistory: (id) => invoke('content.gitHistory', { id }),
    gitRestore: (id, sha) => invoke('content.gitRestore', { id, sha }),
  },
  progress: {
    log: (todoId, percent, note) => invoke('progress.log', { todoId, percent, note }),
    list: (todoId) => invoke('progress.list', { todoId }),
    updateNote: (entryId, note) => invoke('progress.updateNote', { entryId, note }),
  },
  document: {
    versionList: req => invoke('document.versionList', req),
    versionRead: req => invoke('document.versionRead', req),
    versionCreate: req => invoke('document.versionCreate', req),
    import: (todoId, paths) => invoke('document.import', { todoId, paths }),
    pathsForFiles: (files) => files.map((file) => webUtils.getPathForFile(file)),
    list: (todoId) => invoke('document.list', { todoId }),
    create: (req) => invoke('document.create', req),
    refresh: (todoId) => invoke('document.refresh', { todoId }),
    read: (todoId, fileName) => invoke('document.read', { todoId, fileName }),
    write: (todoId, fileName, content, expectVersion) =>
      invoke('document.write', { todoId, fileName, content, expectVersion }),
    rename: (todoId, fileName, title) => invoke('document.rename', { todoId, fileName, title }),
    remove: (todoId, fileName) => invoke('document.remove', { todoId, fileName }),
  },
  drawing: {
    export: (id) => invoke('drawing.export', { id }),
    exported: (payload) => invoke('drawing.exported', payload),
    contextResult: (payload) => invoke('drawing.contextResult', payload),
    engineResult: (payload) => invoke('drawing.engineResult', payload),
    list: (todoId) => invoke('drawing.list', { todoId }),
    read: (id) => invoke('drawing.read', { id }),
    save: (todoId, scene, id, title) =>
      invoke('drawing.save', { todoId, scene, id, title }),
    delete: (id) => invoke('drawing.delete', { id }),
    rename: (id, title) => invoke('drawing.rename', { id, title }),
    setThumb: (id, dataUrl) => invoke('drawing.setThumb', { id, dataUrl }),
    canvasReady: (payload) => invoke('drawing.canvasReady', { drawingId: payload.drawingId }),
    canvasGone: (drawingId) => invoke('drawing.canvasGone', { drawingId }),
    applied: (payload) =>
      invoke('drawing.applied', {
        opId: payload.opId,
        drawingId: payload.drawingId,
        ok: payload.ok,
        error: payload.error,
      }),
  },
  link: {
    update: (req) => invoke('link.update', req),
    openApp: (id) => invoke('link.openApp', { id }),
    pickFile: () => invoke('link.pickFile', {}),
    openLocal: (id, action) => invoke('link.openLocal', { id, action }),
    list: (todoId) => invoke('link.list', { todoId }),
    add: (req) => invoke('link.add', req),
    remove: (id) => invoke('link.remove', { id }),
    fetchMeta: (url) => invoke('link.fetchMeta', { url }),
  },
  appLink: {
    list: () => invoke('appLink.list', undefined),
    save: (application) => invoke('appLink.save', application),
    remove: (id) => invoke('appLink.remove', { id }),
    pin: (id, pinned) => invoke('appLink.pin', { id, pinned }),
    discover: () => invoke('appLink.discover', undefined),
    extractIcon: (req) => invoke('appLink.extractIcon', req),
    listInstalledApplications: () => invoke('appLink.listInstalledApplications', undefined),
    import: () => invoke('appLink.import', undefined),
    export: (id) => invoke('appLink.export', { id }),
    test: (req) => invoke('appLink.test', req),
  },
  inbox: {
    attach: (args: InboxAttachArgs) => invoke('inbox.attach', args),
    attachBlob: (args: InboxAttachBlobArgs) => invoke('inbox.attachBlob', args),
    rename: (args: InboxRenameArgs) => invoke('inbox.rename', args),
    list: (args: InboxListArgs) => invoke('inbox.list', args),
    read: (args: InboxReadArgs) => invoke('inbox.read', args),
    remove: (args: InboxRemoveArgs) => invoke('inbox.remove', args),
  },
  settings: {
    get: () => invoke('settings.get', undefined as never),
    checkSandbox: () => invoke('settings.checkSandbox', undefined as never),
    pickSandboxDirectories: () => invoke('settings.pickSandboxDirectories', undefined as never),
    set: (patch: SettingsPatchArgs) => invoke('settings.set', patch),
    chooseDataDir: () => invoke('settings.chooseDataDir', undefined as never),
  },
  app: {
    compact: (enabled, todoId) => invoke('app.compact', { enabled, todoId }),
    compactSize: (count) => invoke('app.compactSize', { count }),
    compactConfigure: (patch) => invoke('app.compactConfigure', patch),
    compactMenu: () => invoke('app.compactMenu', undefined),
    compactTaskMenu: (todoId) => invoke('app.compactTaskMenu', { todoId }),
    compactProgress: (todoId) => invoke('app.compactProgress', { todoId }),
    popupMenu: () => invoke('app.popupMenu', undefined as never),
    popupMenuCategory: (category: string) => invoke('app.popupMenuCategory', { category }),
    pickFile: () => invoke('app.pickFile', undefined as never),
    screenshot: (args) => invoke('app.screenshot', args),
    importBlob: (args: { conversationId: string | null; name: string; mime: string; dataUrl: string }) =>
      invoke('ai.attachment.importBlob', args),
    relinkDraft: (args: { conversationId: string; paths: string[] }) =>
      invoke('ai.attachment.relinkDraft', args),
    action: (action) => invoke('app.action', { action }),
    osUser: () => invoke('app.osUser', undefined as never),
    setFocus: (focus) => invoke('app.focus.set', { focus }),
    getFocus: () => invoke('app.focus.get', undefined as never),
    openTaskDir: (todoId) => invoke('app.openTaskDir', { todoId }),
    openLogDir: () => invoke('app.openLogDir', undefined as never),
    setTitleBarOverlay: (opts: { dim: boolean }) => invoke('app.setTitleBarOverlay', opts),
    /** Snapshot query — current core + ai startup state. Renderer MUST call
     *  this once before subscribing to `app:startup` so it doesn't miss a
     *  ready transition that fired between page-load and listener-ready. */
    startupGet: () => invoke('app.startup.get', undefined as never),
    /** UX-01 AI retry. */
    startupRetry: (component: 'ai') => invoke('app.startup.retry', { component }),
    /** SEC-01 — enable / disable the JSON-RPC bridge. The token field
     *  in the response is auto-generated on first enable; the user
     *  must copy it (the settings UI shows it once, with a copy button). */
    sdkBridgeSetEnabled: (enabled: boolean) => invoke('app.sdkBridge.setEnabled', { enabled }),
    /** SEC-01 — generate a fresh capability token. Always disables the
     *  bridge; user re-enables afterwards. */
    sdkBridgeRotateToken: () => invoke('app.sdkBridge.rotateToken', undefined as never),
    /** OBS-01 — produce a redacted diagnostics bundle. The renderer is
     *  responsible for writing the `json` field to a user-chosen path
     *  via `dialog.showSaveDialog`. The bundle is redacted in main —
     *  no key / token / absolute path is exposed. */
    diagnosticsExport: () => invoke('app.diagnostics.export', undefined as never),
    /** OBS-01 — drive the OS Save dialog and write the bundle to the
     *  chosen path. Returns the absolute path on success. */
    diagnosticsSaveToFile: (defaultName: string, json: string) =>
      invoke('app.diagnostics.saveToFile', { defaultName, json }),
    /** QUALITY-01 — run deterministic task-health rules. Returns
     *  the issue list + checkedAt timestamp. The renderer is
     *  expected to call this on boot, after `app:data-changed`,
     *  and when the user opens the 健康 pane. */
    healthCheck: () => invoke('app.health.check', undefined as never),

    backupCreate: (destDir: string) =>
      invoke('app.backup.create', { destDir }),
    /** REL-01 MVP-1 — native folder picker for backup destination.
     *  Returns `{ canceled: true }` on dismiss. */
    backupChooseDest: () => invoke('app.backup.chooseDest', undefined as never),

    rendererReady: () => invoke('app.renderer.ready', undefined as never),
    /** Auto-updater (electron-updater → GitCode releases feed).
     *  `updaterStatus` reads the latest known feed state without
     *  hitting the network (suitable for the about-pane mount
     *  render); `updaterCheck` forces a network round-trip and
     *  returns the post-check state; `updaterInstall` calls
     *  quitAndInstall which restarts the app and applies the
     *  downloaded update. dev mode returns a `devMode:true`
     *  status so the renderer can disable the button. */
    updaterStatus: () => invoke('app.updater.status', undefined as never),
    updaterCheck: () => invoke('app.updater.check', undefined as never),
    updaterInstall: () => invoke('app.updater.install', undefined as never),
  },
  capture: {
    submit: (args: CaptureSubmitArgs) => invoke('capture.submit', args),
  },
  ai: {
    // AI uses streaming via app events rather than invoke; main pushes to ai:stream.
    // These methods are reserved for non-streaming admin ops.
    health: () => invoke('ai.health', undefined as never),
    models: () => invoke('ai.models', undefined as never),
    /** Cancel the in-flight turn on a conversation. */
    cancel: (conversationId, invocationId) =>
      invoke('ai.cancel', { conversationId, invocationId }),
    ask: (req) => invoke('ai.ask', req),
    execution: (conversationId) => invoke('ai.execution', { conversationId }),
    steer: (req) => invoke('ai.steer', req),
    parseCapturePreview: (text) => invoke('ai.parseCapturePreview', { text }),
    suggestTags: (req) => invoke('ai.suggestTags', req),
  },
  conversation: {
    list: (opts) => invoke('ai.conversation.list', opts ?? {}),
    create: (input) => invoke('ai.conversation.create', input ?? {}),
    rename: (id, title) => invoke('ai.conversation.rename', { id, title }),
    archive: (id) => invoke('ai.conversation.archive', { id }),
    unarchive: (id) => invoke('ai.conversation.unarchive', { id }),
    delete: (id) => invoke('ai.conversation.delete', { id }),
    confirmDelete: (id, title) => invoke('ai.conversation.confirmDelete', { id, title }),
    deleteMany: (ids) => invoke('ai.conversation.deleteMany', { ids }),
    confirmDeleteMany: (count, titles) => invoke('ai.conversation.confirmDeleteMany', { count, titles: titles ?? [] }),
    history: (id) => invoke('ai.conversation.history', { id }),
  },

  aiUserQuestion: {
    answer: (reqId, answers) => invoke('ai.userQuestion.answer', { reqId, answers }),
  },
  aiUserApproval: {
    answer: (reqId, decision) => invoke('ai.userApproval.answer', { reqId, decision }),
    grantAlways: (req) => invoke('ai.userApproval.grantAlways', req),
    grantSession: (req) => invoke('ai.userApproval.grantSession', req),
  },
  aiTools: {
    listGranted: (req) => invoke('ai.tools.listGranted', req ?? {}),
    revoke: (req) => invoke('ai.tools.revoke', req),
  },

  aiPermissionPreset: {
    get: (req?: { conversationId?: string }) => invoke('ai.permissionPreset.get', req ?? {}),
    set: (req) => invoke('ai.permissionPreset.set', req),
    confirm: (req) => invoke('ai.permissionPreset.confirm', req),
  },
  // Tag catalog (DB-backed since v17). All mutations broadcast
  // `app:tags-changed`; consumers should re-fetch on receipt.
  tag: {
    list: (opts) => invoke('tag.list', { activeOnly: opts?.activeOnly }),
    activeCatalog: () => invoke('tag.activeCatalog', undefined as never),
    rename: (oldName, newName) => invoke('tag.rename', { oldName, newName }),
    recolor: (name, color) => invoke('tag.recolor', { name, color }),
    merge: (sources, target, newColor) =>
      invoke('tag.merge', { sources, target, ...(newColor ? { newColor } : {}) }),
    previewCleanup: () => invoke('tag.previewCleanup', undefined as never),
    applyCleanup: (actions) => invoke('tag.applyCleanup', { actions }),
    reactivate: (name) => invoke('tag.reactivate', { name }),
  },
  on: onAppEvent,
  screenshot: {
    state: () => invoke('screenshot.state', undefined as never),
    finish: args => invoke('screenshot.finish', args),
  },
};

contextBridge.exposeInMainWorld('todoList', api);

// Allow-listed event channels for the renderer.
contextBridge.exposeInMainWorld('__todo_event_channels__', APP_EVENTS);

// dev / prod 标记。main 进程通过 webPreferences.additionalArguments 传入
// `--todo-list-dev`（`pnpm dev` / `pnpm preview` 会带，`pnpm dist` 安装后
// 不会）。preload 里拿不到 `app`（主进程专属模块），所以走 process.argv。
// renderer 入口用它给窗口标题、topbar 品牌加 DEV 后缀。
contextBridge.exposeInMainWorld('__DEV__', process.argv.includes('--todo-list-dev'));
