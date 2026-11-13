# Architecture

Source-of-truth guide to how **AI待办** is actually wired together today.
Every file path, IPC channel, event name, and security setting named in
this document can be found by `grep` in the current source tree.

> **Task-creation and storage contract.** This document intentionally
> does not duplicate the task-creation paths, AI intent envelope, or
> the per-task file projection rules. Read
> [`docs/task-creation-and-storage.md`](./task-creation-and-storage.md)
> alongside this one — that document is authoritative for those areas
> and is updated together with the relevant source.

> **Architecture decisions.** Short, durable ADRs (background, decision,
> impact, boundaries) live in [`docs/adr/`](./adr/). When a section
> below cites "ADR-xxx" it points there.

## Document conventions

The body of each section is divided into three labeled bands:

- **Current state** — what the source actually does today, with file
  pointers the reader can verify.
- **Known issues** — concrete gaps acknowledged by the source but not
  yet closed. These are real risks, not aspirations.
- **Target state** — directional plans; never claimed as already done.
  Anything from the `docs/architecture-improvement-roadmap.md` or the
  `docs/proposals/` folder belongs here unless the source confirms
  otherwise.

## 1. Process layout

Three processes cooperate:

| Process         | Entry point                                | Role                                                                 |
| --------------- | ------------------------------------------ | -------------------------------------------------------------------- |
| Main (Node)     | `src/main/index.ts`                        | Lifecycle, DB, file stores, IPC handlers, AI runtime, tray, updater |
| Preload (Node)  | `src/preload/index.ts` (built to `index.cjs`) | Single contextBridge surface exposed as `window.todoList`            |
| Renderer (Chromium) | `src/renderer/index.html` → `main.tsx` → `App.tsx` | React UI; reaches main only via `window.todoList.*`                 |

A fourth, optional renderer entry `src/renderer/capture.html` (loaded
through `src/main/shortcuts/capture.ts`) hosts the quick-capture
window opened from the global hotkey. It is the only second window the
app currently creates; it shares the same preload script and the same
`window.todoList` bridge.

### 1.1 Main entry — `src/main/index.ts`

**Current state.**

1. **Single-instance lock** (`requestSingleInstanceLock`) — second
   launches surface the existing window via the `second-instance`
   handler. DEV escape hatch: `ELECTRON_ALLOW_MULTI_INSTANCE=1`
   disables the lock when Ctrl+C orphans the previous process.
2. **Privileged scheme registration** — `protocol.registerSchemesAsPrivileged`
   declares `app://` (renderer assets) and `attachment://`
   (inbox_attachments bytes) as standard + secure + fetch + CORS
   enabled, **before** `app.whenReady()` resolves. This is required:
   the renderer cannot use a scheme that wasn't registered first.
3. **`app.whenReady()` → `bootstrap()`** — every subsequent step is
   sequenced inside one async function. Phase markers are tracked by
   `src/main/startup-state.ts` so the renderer can paint a non-React
   splash and wait for `core: ready` before mounting React (see
   §1.3).
4. **Settings** — `SettingsStore` reads `${userData}/config.json` (a
   stable path independent of `dataDir`) to obtain the data directory
   `${dataDir}`.
5. **Directory bootstrap** — `${dataDir}`, `${dataDir}/todos`,
   `${dataDir}/drawings`, `${dataDir}/inbox-attachments` and the AI
   workspace directory are created with `mkdirSync({recursive:true})`.
   Constants come from `src/shared/constants.ts`:
   `ROOT_DIR_NAME = '.todo-list'`, `TODOS_SUBDIR = 'todos'`,
   `DRAWINGS_SUBDIR = 'drawings'`, `ATTACHMENTS_SUBDIR = 'inbox-attachments'`,
   `AI_WORKSPACE_SUBDIR = 'ai-workspace'`.
6. **No database** — 2.0 ships no database engine, no schema and no
   migration code. Every kind of state lives in files (see §4). If a
   1.x `db.sqlite` is found in the data directory, bootstrap only logs
   a warning: the file is neither read nor deleted, because 2.0 has no
   data channel from 1.x. Users who still need their old data have to
   export it from a 1.x install themselves.
7. **Tag catalog backfill** — the tag service's
   `ensureFromTagsTable()` walks the task metadata and adds any
   task-applied name the catalog missed. The catalog itself lives in
   the config file (`PersistedSettings.tags`); there is no tag table.
8. **Repositories and file stores** — `TodoRepo(onTagsAttached, deps)`
   (`src/main/files/todo-repo.ts`; the hook routes every new/updated
   tag name into the catalog), `TagService(settings, taskMeta)`,
   `ConversationStore(workspace)`
   (`src/main/files/conversation-store.ts`), `TaskDirectoryStore`,
   `MarkdownStore`, `DrawingStore`, `DocumentStore`,
   `InboxStore`.
9. **IPC router + handlers** — `installRouter()` registers the single
   `ipcMain.handle('__todo_router__', …)` proxy; every business
   module (`registerTodoHandlers`, `registerContentHandlers`,
   `registerDocumentHandlers`, `registerLinkHandlers`,
   `registerInboxHandlers`, `registerTagHandlers`,
   `registerSettingsHandlers`, `registerAppHandlers`,
   `registerCaptureHandlers`, `registerCapturePreviewHandler`,
   `registerAiHandlers`, `registerStartupHandler`) calls
   `register(channel, handler)` and the router validates each channel
   against the allowlist in `src/shared/channels.ts`.
10. **`startupState.markCoreReady()`** — flips the core component to
    `ready`; the renderer's splash observes this through `app:startup`
    events and only then mounts the React app.
11. **Background work** — DSH runtime (`initDshContainer` +
    `registerAiHandlers` + `bindAiDeps`), SDK bridge,
    auto-archive sweep, plan reminder,
    capture controller, tray, clipboard watcher, application menu,
    auto-updater — all run as deferred `void (async () => …)()` or
    fire-and-forget after `markCoreReady`. AI and SDK failures log a
    warning and set `ai = failed` / `sdk = skipped`; they never throw
    out of the bootstrap.
12. **Window close / quit** — `main.on('close')` hides to tray in
    production, quits in dev (so the single-instance lock releases);
    `app.on('before-quit')` destroys capture + tray + clears the
    archive interval timer, stops the plan reminder, and flushes the
    pending task-directory auto-commit.

**Known issues.**

- The bootstrap function is still ~480 lines and does too many things.
  See ADR-001 in [`docs/architecture-improvement-roadmap.md`](./architecture-improvement-roadmap.md)
  and ARCH-02 in the same document — that refactor is the next step
  but has not landed.
- The tag catalog is read from `config.json` at boot, and
  `ensureFromTagsTable()` walks every task's `todo.json` to find
  names the catalog missed. On a large library that scan is O(tasks)
  on the critical path.

**Target state.**

- See ARCH-02 / ARCH-03 in the roadmap: extract `DataServices`,
  `IpcModules`, `BackgroundServices`, `WindowManager`, and the
  startup state machine from `index.ts`. Not yet implemented.

### 1.2 Preload — `src/preload/index.ts`

**Current state.**

- Built output: `out/preload/index.cjs` (referenced as
  `webPreferences.preload` in `createMainWindow()`).
- `contextBridge.exposeInMainWorld('todoList', api)` exposes the
  `TodoListApi` interface from `src/shared/todo-list-api.ts`.
- All renderer→main calls go through `invoke('__todo_router__', channel, req)`;
  the renderer never sees `ipcRenderer` directly.
- All main→renderer events go through `on(event, cb)` (also bridged);
  the allowlist is `APP_EVENTS` in the preload file itself, plus a
  parallel `exposeInMainWorld('__todo_event_channels__', APP_EVENTS)`
  for tests / debugging.
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: false`
  (the renderer still uses `require` indirectly through ESM
  imports; this is a known constraint — see known-issues).

**Known issues.**

- `sandbox: false` is intentional today (the renderer entry runs an
  inline `<script>` in `index.html` for the splash that uses
  `window.close()` / `window.location.reload()` without the context
  bridge; turning sandbox on would require rewriting the splash).
  The trade-off is documented inline in `createMainWindow`.
- The event allowlist is duplicated in `APP_EVENTS` and
  `AppEventMap`/`AppEvent`; drift between them is caught only by
  `pnpm typecheck`.

**Target state.**

- ARCH-04 in the roadmap wants a single registry-derived allowlist;
  not yet implemented.

### 1.3 Renderer entry — `src/renderer/index.html` + `main.tsx`

**Current state.**

- Two HTML entries: `src/renderer/index.html` (main app) and
  `src/renderer/capture.html` (capture window). Both load via the
  `app://` custom scheme.
- The main `index.html` ships a non-React splash inside `#splash`
  (inline CSS + inline `<script>` that defines `window.__splash`
  with `setPhase` / `showError` / `remove`). The script runs
  synchronously before the deferred `<script type="module"
  src="./main.tsx">`. The splash paints before any heavy bundle
  downloads.
- `src/renderer/main.tsx`:
  1. reads `window.todoList.app.startupGet()` for the current
     `StartupSnapshot`;
  2. subscribes to `app:startup` events;
  3. when `core.status === 'ready'`, dynamically
     `import('./App')` + `import('react')` + `import('react-dom/client')`,
     creates the React root, and only then calls
     `window.__splash.remove()`.
- `src/renderer/App.tsx` is the shell. It uses
  `React.lazy` + `Suspense` for `SettingsModal`, `TodoEditorPane`,
  `StatsPane`, `DrawingPane`, and `DocumentsView`. Only
  `TodoListPane`, `Topbar`, `Statusbar`, and the chrome are statically
  imported.
- Routing is a hand-rolled hash router (`src/renderer/router.ts`,
  ~115 lines). There is no `react-router` dependency.
- Data hooks live in `src/renderer/hooks/useTodoListApi.ts` —
  `useTodos`, `useTodo`, `useSettings`, `useSettingsPatchWithToast`,
  `useTagCatalog`, `useTagList`, `useSearch`, `useStats`, etc.
  Cross-window data invalidation is mediated by the
  `src/renderer/data-bus.ts` per-scope counters.

**Known issues.**

- The renderer's first mount depends on `window.__splash` existing;
  the inline script in `index.html` is the only thing that makes it
  available before the bundle parses.
- The dynamic-import chain (`App` → React → react-dom/client) is
  partly an artifact of the splash logic; future refactors may
  collapse it once `App.tsx` is no longer required to be lazy-imported.

**Target state.**

- Long-term: treat the splash as a thin React island, or move to a
  single React render from the start. Currently deferred.

## 2. Window lifecycle and security

**Current state.**

- `createMainWindow()` in `src/main/index.ts` builds a single
  `BrowserWindow` with:
  - `show: false` until `ready-to-show`;
  - `backgroundColor: '#FFFFFF'` (avoids the default white flash
    while the renderer paints);
  - frameless `titleBarStyle: 'hidden'` with a `titleBarOverlay`
    coloured `#F6F7F9` (icon-glyph colour `#4A4F57`, height 44) so
    the native min/max/close stays usable;
  - `autoHideMenuBar: true` (menu hides until Alt is pressed);
  - icon `resources/icon.ico` on Windows, `icon.png` elsewhere (the
    `.ico` is required for the Windows taskbar);
  - `webPreferences`: `contextIsolation: true`,
    `nodeIntegration: false`, `sandbox: false`, `preload` pointing
    at the compiled `out/preload/index.cjs`.
- Renderer URL: in dev, `process.env['ELECTRON_RENDERER_URL']`; in
  production, `app://todo-list/index.html`.
- `setWindowOpenHandler` denies all `window.open` and forwards to
  `shell.openExternal` instead.
- `protocol.handle('app', …)` serves files under `out/renderer`
  through `net.fetch('file://…')`.
- `protocol.handle('attachment', …)` serves the bytes of an
  attachment recorded in the task's `todo.json` back to the
  renderer, without ever exposing the on-disk path.

**Known issues.**

- The CSP shipped in `index.html` allows `https://rsms.me` to load
  Inter from the rsms CDN; for fully-offline operation this should
  become a local copy. Not a security issue, only a deployment one.
- `sandbox: false` is a known renderer hardening gap; see §1.2.

## 3. IPC contract

**Current state.**

- Single proxy channel `__todo_router__` from `ipcMain.handle` in
  `src/main/ipc/router.ts`. Every renderer call carries
  `(channel, payload)`; the router rejects channels not declared in
  `src/shared/channels.ts`'s `DECLARED_CHANNELS` set.
- Type discipline is enforced by `IpcChannelName`, `IpcRequest<C>`,
  `IpcResponse<C>` from `src/shared/ipc-schema.ts` — every channel
  in `IpcRegistry` declares both shapes.
- Handlers register themselves through `register(channel, handler)`
  from `src/main/ipc/router.ts`. Each module owns its own handler
  file (todo, content, document, link, inbox, tag, settings, app,
  capture, ai, startup). See §1.1 step 9 for the file list.
- Responses are always `IpcResult<T> = { ok:true, data } | { ok:false, code, message }`.
  Handlers that need to translate a thrown exception into a typed
  failure should do so explicitly (most existing handlers wrap in
  `try/catch` and call `failResult('snake_case_code', err.message)`).
- Stream-style events flow main→renderer through the
  `window.todoList.on(event, cb)` bridge. The complete list of
  push-direction event names lives in `APP_EVENTS` in
  `src/preload/index.ts`. Adding an event requires: (1) updating
  `AppEvent` and `AppEventMap` in `src/shared/todo-list-api.ts`;
  (2) adding the channel name to `APP_EVENTS`; (3) wiring the
  broadcast in main (`BrowserWindow.webContents.send(...)`).
- Coarse-grained cross-window invalidation: `app:data-changed`
  carries `{ scope: 'todos' | 'content' | 'drawings' | 'conversations' | 'tags' }`.
  The renderer's `data-bus` keeps per-scope monotonic counters; hooks
  opt in via `useDataVersion([scope])`.

**Known issues.**

- The router's `unknown_channel` rejection log uses
  `logger.warn('router: unknown_channel rejected: <channel>')`, which
  is noisy if the renderer fires requests during a reload. Not
  blocking; tracked as minor.
- Channel allowlist in `channels.ts` is a hand-maintained `Set`. ARCH-04
  wants a registry-derived allowlist.

**Target state.**

- See ARCH-04 in the roadmap.

## 4. Files, repositories, and file projections

**Current state.**

- **There is no database.** 2.0 ships no database engine, no schema and
  no migration code; every kind of state lives in files on disk. The
  on-disk layout is:

  ```text
  {dataDir}/
    todos/{taskDir}/
      todo.json  progress.md  {noteSlug}.md  {drawingSlug}.excalidraw
      thumbs/  attachments/
    drawings/  inbox-attachments/
    ai-workspace/
      conversations/{base64url(id)}/{conversation.json, sessions/*.jsonl}
      images/  inbox/
  ```

  User configuration lives in `${userData}/config.json`, outside the
  data directory, so the data directory can be relocated without losing
  credentials. The decision is recorded in
  [`docs/adr/008-files-are-the-only-source-of-truth.md`](./adr/008-files-are-the-only-source-of-truth.md).
- A task is a directory under `todos/` plus one `todo.json`. The
  `todo.json` records the task `id`; that is the whole task↔directory
  association, so nothing can drift away from the files.
- **No 1.x upgrade path.** 2.0 does not read, convert or delete a 1.x
  `db.sqlite`; it only logs a warning when one is found. Old data has
  to be exported from a 1.x install by the user.
- Search has no persistent index. `TaskSearch`
  (`src/main/files/task-search.ts`) matches title / tag / metadata in
  memory and reads the body from disk only when a snippet is needed.
- Repositories:
  - `TaskRepo` (`src/main/files/task-repo.ts`) — the task
    repository. Reads and writes `todo.json`; returns rich `Todo`
    objects with `tags`, `drawingIds`, `attachmentIds` folded in.
    `src/main/files/todo-repo.ts` is only a thin facade over it.
  - `TagService` (`src/main/tags/tag-service.ts`) — owns the tag
    catalog (name / color / retiredAt) in the config file; the
    per-task associations live in `todo.json` too. Provides
    `list` / `activeCatalog` / `ensureFromTagsTable` /
    `activateUsedNames` / `rename` / `merge` / `previewCleanup` /
    `applyCleanup` / `reactivate`.
  - `ConversationStore` (`src/main/files/conversation-store.ts`) —
    owns `<workspace>/conversations/<id>/` (`conversation.json` =
    list metadata, `sessions/*.jsonl` = the transcript).
- File stores live in `src/main/files/`:
  - `TaskMetaStore` — owns `todo.json` (task fields, tag
    associations, links, attachments, progress timeline, document
    UUID list) and the id → directory index built by scanning
    `todos/*/todo.json`.
  - `MarkdownStore` — owns `progress.md` bodies.
  - `DrawingStore` — owns `{drawingId}.excalidraw` JSON scenes
    and `thumbs/{drawingId}.thumb.png`.
  - `DocumentStore` — file-is-document: the directory listing is
    the index; each file keeps its own version records.
  - `InboxStore` — owns the attachment records in `todo.json` and
    the file bytes under `{taskDir}/attachments/`.
  - `TaskDirectoryStore` — the resolver every file store reaches
    through to locate a task's directory. It reads the association
    from `todo.json` (via `TaskMetaStore`), never from a title or a
    lookup table.
- Storage paths come from `src/shared/constants.ts`
  (`ROOT_DIR_NAME`, `TODOS_SUBDIR`, `AI_WORKSPACE_SUBDIR`, …) plus
  `src/main/files/paths.ts` for slug rules. The data layout is
  versioned by `DATA_LAYOUT_VERSION` in the same file; the constant
  only labels backups and diagnostics bundles.
- `src/main/files/task-auto-commit.ts` commits to the task data
  directory's own Git repository after a write, when that directory
  happens to be a Git repo.
- `src/main/git-history.ts` manages a per-task `.git` repo for
  document history when Git is available on `PATH`; failures degrade
  silently and each document keeps its own version records in the file
  itself.

**Known issues.**

- The task index is rebuilt by scanning `todos/*/todo.json` at
  boot. On a very large install this is the slowest boot step that
  touches every task.
- The progress timeline in `todo.json` can grow; there is no
  automated compaction beyond the per-write burst-merge window.

**Target state.**

- ARCH-05 / D in the roadmap — split monolithic stores into
  feature-aligned ones. Currently deferred.

## 5. Task creation and storage

**Current state.**

- See [`docs/task-creation-and-storage.md`](./task-creation-and-storage.md)
  for the authoritative contract.
- Two creation paths:
  - **Form** — `src/renderer/components/Composer.tsx` calls
    `window.todoList.todo.create(input)` directly. No AI, no intent
    envelope, no inference.
  - **AI** — the renderer sends an explicit envelope through
    `ai.ask` with `intent: 'create-task'`; main encodes the
    `[todo-list:create-task:v1]` envelope in
    `src/shared/task-creation.ts`. The fixed creation rules live in
    `resources/ai/system-prompt.md` under `创建任务操作`. Historical
    sessions are decoded strictly; loose marker matching is
    forbidden.
- Tag catalog (v17, moved to the config file in v35): the
  catalog is the source of truth; `settings.set({ tags: … })` is
  ignored, the tag service owns it. Renames and merges are restricted
  to valid-task associations; historical-task associations are never
  rewritten. See ADR on the tag catalog in `docs/adr/`.

## 6. DSH runtime and AI integration

**Current state.**

- DSH integration is **real**, not a shim. The previous "fallback
  shim" design described in older docs has been replaced.
- `src/main/dsh/container.ts` returns a tiny bootstrap handle
  (`{ health, models }`) so `ai.health` / `ai.models` work before
  credentials are resolved. The handle logs `'DSH handle ready
  (real runtime is lazy on first ai.ask)'`.
- `src/main/dsh/dsh-runtime.ts` exposes `getDshRuntime(deps)` which
  lazily `await import('@deepseek-ai/dsh-app-boot')` on the first
  `ai.ask`. The boot config is `resources/dsh/cordis.yml`; the
  `DSH_SESSIONS_ROOT` env var is set to
  `${dataDir}/dsh-sessions` *before* the import because cordis YAML
  loader evaluates `!js` expressions at parse time.
- The runtime registers DSH tools, session persistence (JSONL via
  `dsh-session-persistence-jsonl`), and the human-in-the-loop
  bridges for `ask_user_question` / `user-approval`. The renderer
  consumes these as `ai.userQuestion.answer` / `ai.userApproval.answer`
  IPC calls plus push events `ai:user-question-request`,
  `ai:user-approval-request`, plus their timeouts.
- LLM adapter (`src/main/dsh/llm-adapter.ts`) is provider-agnostic.
  Providers are configured through `src/main/dsh/endpoints.ts`,
  which honours `'deepseek'`, `'openai'`, `'anthropic'`, `'gemini'`,
  `'ollama'`, `'shim'` (offline / no-creds), and `'custom'`
  (user-defined base URL + key). When `shim` is selected,
  `ai.health` returns `{ ok:false, mode:'shim' }` and `ai.ask`
  short-circuits.
- Tool descriptions and parameter shapes are centralised in
  `dsh-runtime.ts`; the AI behavior contract is in
  `resources/dsh/cordis.yml`.

**Known issues.**

- Lazy DSH boot is the dominant cold-start cost after the splash
  landed. The startup-state AI component (`pending` → `ready` /
  `failed`) exposes this to the renderer; the renderer shows
  "AI 正在准备" in the AI pane area without blocking the rest of
  the UI. A failed DSH boot surfaces as
  `ai.ask → dsh_unavailable`; task management continues to work.
- AI init failure does not roll back core-ready. The app stays
  usable for non-AI flows; the AI pane is disabled until next
  launch (no auto-retry in the current source).
- The boot costs are still measured per phase via the
  `startup[ai]` log lines in `${userData}/todo-list.log`; the
  optimizer (worker-thread split, native tool offload) is not
  done.

**In-session AI retry (UX-01).**

After a failed DSH boot the renderer can ask main to retry
without quitting the app. The path is:

1. `AIPane.tsx` subscribes to `app:startup` via
   `useStartupAiState()` (renderer hook in
   `src/renderer/hooks/useTodoListApi.ts`). When
   `ai.status === 'failed'` it renders a banner with a
   "重试" button.
2. The button calls `window.todoList.app.startupRetry('ai')`,
   which lands on `app.startup.retry { component: 'ai' }` in
   `src/main/ipc/startup-handler.ts`. The handler enforces
   single-flight: concurrent retries return
   `{ accepted: false, reason: 'already_in_flight' }` (or
   `'not_failed'` if the AI component is already ready / loading).
3. On accepted retry, main calls
   `startupState.tryStartAiRetry()`, which owns the loading
   transition + a single-flight guard
   (`StartupState.aiRetryInFlight`). The closure supplied by
   `src/main/index.ts` (`bootAiAndDispatch('retry')`) then
   re-runs the same DSH boot the first-time path runs.
4. Before re-booting, `resetDshRuntimeForRetry()` (exported
   from `src/main/dsh/dsh-runtime.ts`) disposes any cached
   `DshRuntime` and nulls the `runtimePromise` so the next
   `getDshRuntime()` triggers a fresh boot.
5. Boot outcome flows through `markAiReady()` /
   `markAiFailed(reason)` (unchanged) and is pushed to the
   renderer as `app:startup`. `finishAiRetry()` clears the
   single-flight guard.
6. The renderer hook observes the push event and re-renders
   without polling. AI pane is fully usable again once the
   status reaches `ready`.

`SettingsModal.tsx` also wires auto-retry: when the AI
component is currently `failed` and the user saves a model /
provider / API key / custom provider change, the renderer calls
`app.startupRetry('ai')` immediately so a corrected
configuration flips the AI pane back online without the user
having to bounce to the AI pane.

This feature closes the UX gap that previously forced a full
quit-and-relaunch to recover from `ai.status === 'failed'`. It
does **not** introduce a new IPC surface for arbitrary config
changes, does **not** add a second AI boot path, and does
**not** change the core / ai startup independence — `core`
remains untouched and task management stays usable throughout
the retry.

**Splash-gated DSH warm-up (STARTUP-DSH-001).**

Prior to this change, the splash came down as soon as `core`
became ready. The first user interaction that touched the AI
panel paid the full Cordis cold-boot cost (dynamic
`@deepseek-ai/dsh-app-boot` import + cordis.yml parse +
plugin tree assembly + adapter registration + tools
registration + session persistence handle acquisition +
listener installation). On a cold Windows process this could
push the BrowserWindow into "未响应" before the AI pane
had any content.

The new gate is:

```text
core.status === 'ready'
  AND
  (ai.status === 'ready' OR ai.status === 'failed')
```

`ai.failed` is treated as "DSH local boot failed" (cordis.yml
missing, plugin tree didn't assemble, a critical ctx service
like `llm` / `tools` / `agents` was absent). It does **not**
block the splash from coming down: the AIPane renders its own
"AI 初始化失败" banner and the rest of the app is fully usable.
Network / API-key / provider failures are surfaced per-request
inside `ai.ask` and never reach the splash.

The orchestration lives in three places:

1. `src/main/dsh/dsh-runtime.ts` exports
   `warmupDshRuntime(deps)`. It is a thin wrapper around the
   existing `getDshRuntime(deps)` singleton that throws a
   typed `DshBootFailedError` when the boot resolves to `null`
   (cordis.yml missing / boot returned null). Concurrent
   callers share the same `runtimePromise` — single-flight
   remains an invariant of `getDshRuntime`, not of the new
   wrapper. The runtime also exposes a `persistence` field
   built from the live `sessionPersistence` ctx service via
   the new `buildOrphanMigrationFacade(persistenceApi)` helper.

2. `src/main/index.ts` now awaits `warmupDshRuntime` inside
   the boot body, then runs `migrateOrphanSessions` with the
   runtime's facade. `markAiReady()` is only called after
   both succeed. The previous parallel Cordis boot path
   (`boot('todo-list-migrate', ...)` inside
   `bootPersistenceOnly()`) is **gone** — orphan migration
   reuses the formal runtime's persistence, no second plugin
   tree. Migration failures are logged at warn but do not
   downgrade `ai` from ready to failed (per the STARTUP-DSH-001
   step 五 compatibility requirement: migration isn't a hard
   runtime dependency).

3. `src/renderer/main.tsx` waits for the combined gate
   above before dynamically importing the App bundle.
   `mountPromise` (Promise-typed, not boolean) is the
   single-flight guard — assigned on first entry, awaited on
   every subsequent snapshot/event so React StrictMode +
   duplicate startup events cannot trigger two App dynamic
   imports.

Things the splash does **not** wait for (deliberately):

- `ai.ask` provider discovery / `/models` calls
- API key validation
- Conversation list rendering (the workspace scan
  in `ai.conversation.list` is fast enough to render
  immediately after mount)
- Health probe results
- The first model round-trip

Things the splash **does** wait for:

- Core services and IPC registered (existing)
- Local DSH Cordis boot completed (NEW)
- LLM adapter registered (NEW — part of `bootDsh`)
- Domain tools registered (NEW)
- Session persistence handle acquired (NEW)
- Session-title listener registered (NEW)
- User-question + approval listeners registered (NEW)
- Singleton `DshRuntime` object constructed (NEW)

This means a successful `ai.ready` guarantees the first
`ai.ask` does not pay any Cordis-boot cost; it only pays the
per-request cost of `ensureAgent` (resume-or-create on the
JSONL backend) + the actual model call.

**Known issues.**

- The cold-start Cordis boot is still the slowest phase in
  the trace (~1–3 s on warm cache, more on cold Windows
  install). The roadmap target is worker-thread split for
  `bootDsh()` (outside this task's scope).
- The splash gate cannot distinguish "DSH boot is taking a
  long time because the dep tree is still loading" from
  "DSH boot genuinely failed". The 4 s "启动时间较长…"
  hint is the only signal. A future iteration could
  surface per-phase progress from `bootDsh()` itself.

**Background DSH warm-up (STARTUP-AI-ASYNC-002).**

STARTUP-DSH-001 was correct in spirit but still kept the splash
up for the entire 22 s DSH cold-boot window on a cold Windows
install. The brief measured `startup[ai]: DSH runtime warmed
(boot) @ 22190ms` — long enough that Windows flagged the
BrowserWindow as "未响应" while Cordis / dynamic imports
starved the main-process event loop. STARTUP-AI-ASYNC-002
decouples the splash from DSH entirely so the user lands in
the task list immediately and the DSH warm-up happens in the
background behind an AIPane loading overlay.

The new gate is just:

```text
splash 退出条件 = core.status === 'ready'
```

The AI component's status is owned by the AIPane once the
React tree mounts — pending / loading / ready / failed are all
rendered inside the AI panel without ever blocking the splash.
`ai.ready` retains its strict local-DSH-boot semantics from
STARTUP-DSH-001 (cordis.yml resolved + dsh-app-boot imported
+ `boot('todo-list', ...)` completed + ctx.llm / tools /
agents exist + adapter / tools / persistence registered +
listeners installed + singleton DshRuntime exists); it does
**not** mean provider reachable, API key valid, or a request
will succeed.

The implementation adds one IPC channel:

```text
app.renderer.ready  →  { accepted: boolean }
```

The renderer's `bootstrap()` mounts the App, then waits for
**two** `requestAnimationFrame` ticks inside `mountApp()` so
React's commit-and-paint cycle has flushed before signalling
back to main. main's handler is idempotent — the first arrival
schedules `bootAiAndDispatch('boot')`, subsequent arrivals
(renderer reload, second window, StrictMode double-effect)
return success without re-booting because the underlying
`runtimePromise` is shared with the UX-01 retry path.

Three additional defensive pieces keep the deferred boot from
forking or racing:

1. **`peekDshRuntime()` in `src/main/dsh/dsh-runtime.ts`** —
   a SYNCHRONOUS, non-triggering read of the cached
   `DshRuntime` (or `null` if no boot has finished yet). Used
   by `ai.ask`, `ai.cancel`, and `ai.conversation.history` to
   short-circuit with `ai_not_ready` while the warm-up is in
   flight, so a stale StrictMode double-effect / external API
   caller cannot accidentally kick off a second boot.
   Implemented as a module-scoped `resolvedRuntime` snapshot
   that's updated inside `getDshRuntime`'s `.then` handler and
   cleared by `resetDshRuntimeForRetry`. The `runtimePromise`
   Promise cannot be inspected mid-flight, hence the
   side-channel.

2. **AIPane effects gated on `aiStartup.status === 'ready'`**
   — both `ai.conversation.list` and `ai.conversation.history`
   effects explicitly early-return while the AI component is
   pending / loading. When the status flips to `ready`, the
   effects automatically re-run (each has `aiStartup.status`
   in its dependency array), so no manual reload is needed.
   `historyLoaded` is left untouched during the gate so a
   post-ready run still finds the conversation cold-loaded.

3. **External AI-create requests queue, not drop** — if the
   `externalSubmit` event arrives while `aiStartup.status` is
   not 'ready', it is copied into `pendingExternalSubmit` and
   `onExternalSubmitConsumed` is called immediately so the
   App-side state clears. A separate branch of the same
   effect drains the queue the moment the status flips to
   'ready'. Per the brief's regression-10.14 requirement: no
   user-typed task-creation request is silently consumed.

The AIPane priority chain for the composer block is now:

```text
DSH pending/loading → DSH failed → HITL question/approval
  → current turn busy → provider not configured → normal
```

While DSH is pending or loading the AIPane body renders a
single `.aipane__boot` card (centered spinner + "正在启动 AI
助手…" + secondary copy "任务列表和详情仍可正常使用").
The new-conversation button and history-dropdown trigger are
both disabled, and `currentTurns` is gated so the existing
"这条对话还没有消息" empty state cannot appear during
boot. The provider-notice (rendered when settings haven't
been completed) is suppressed in favor of the boot card —
the user sees the boot state, not a configuration prompt that
they can't act on yet.

**DSH boot timing + event-loop latency.**

The `src/main/dsh/boot-probe.ts` helper wraps the entire
`bootDsh` body with a `node:perf_hooks.monitorEventLoopDelay`
histogram (20 ms resolution). It records four sub-phase
durations (dynamic import, Cordis `boot()`, post-Cordis
assembly, total) AND five event-loop summary fields
(`max`, `p99`, `p95`, `mean`, `samples`) and emits them in a
single structured log line:

```text
startup[ai]: DSH boot ok total=22190ms dynImport=12000ms
  cordis=9000ms assembly=1190ms | eventLoop:
  samples=1109 max=12.3ms p99=8.5ms p95=5.0ms mean=2.1ms
```

A 22 s boot with `max=12 ms` and `p99=8 ms` is the
"uncomfortable but acceptable" outcome — the main thread was
responsive the whole time, but the user was staring at a
loading spinner for 22 seconds. A 22 s boot with `max=8000ms`
is the "blocking" outcome: even after STARTUP-AI-ASYNC-002
the main thread spent 8 seconds at a time unable to dispatch
IPC, which would still trigger Windows "未响应" warnings
during the boot window. We have measured only the first
scenario in our environments so far; the second scenario
remains a follow-up that would require either:

- moving the DSH cold-boot into an Electron
  `utilityProcess` / Node Worker Thread (the long-term fix);
- or accepting the splash-gate architecture entirely and
  warning the user about a long first launch (the interim
  fallback).

The probe path is private to `bootDsh` — no leak into
per-request paths, no allocation per `ai.ask`. The boot
summary is logged exactly once per boot (ok / failed /
skipped are mutually exclusive outcomes).

**Things the splash does NOT wait for (deliberately, under
STARTUP-AI-ASYNC-002).** Same list as under STARTUP-DSH-001,
plus:

- Local DSH Cordis boot (used to block under STARTUP-DSH-001)
- LLM adapter registration
- Domain tools registration
- Session persistence handle acquisition
- Session-title listener registration
- User-question + approval listener registration
- Singleton `DshRuntime` object construction

**Known issues.**

- Provider network is probed lazily on the first `ai.ask`.
  A user who has completed settings but is offline sees
  "ready" for a few seconds before their first message
  returns a typed network error. That's acceptable — the
  alternative (blocking ai.ready on a network probe) would
  re-introduce the "splash waiting on provider" failure mode.
- The `app.renderer.ready` handshake relies on the renderer
  actually mounting and reaching the second RAF. A renderer
  crash before that point leaves the AI panel stuck in
  'pending' forever (no splash; no retry). The splash itself
  has a chunk-load fatal banner that catches the most common
  crash class; deeper React render errors still surface via
  the static `window.onerror` hook in `index.html`. The next
  iteration could add a "force-start AI" fallback in the
  Settings → AI pane.
- The boot probe adds a small CPU cost (one histogram
  interval timer at 20 ms resolution). Negligible — the
  histogram is `disable()`d at boot completion. We don't
  enable it for retry boots (they reuse the same helper,
  which currently opens a fresh histogram on every entry —
  fine, retry boots are rare).

**Target state.**

- ARCH-03 / F / G in the roadmap — tighter AI / DSH boundary,
  cleaner component adoption. `docs/proposals/dsh-component-adoption.md`
  describes a phased migration onto `dsh-client-ui-*` packages.
  `docs/proposals/aipane-rendering-upgrade.md` is **historical** —
  it proposes a DSH stream chunk protocol that does not match the
  current `BlockAssembler` design; do not treat it as a target.

## 7. Core / AI startup independence

**Current state.**

- `src/main/startup-state.ts` holds two independent components:
  - `core` — `pending` → `loading` (phase walk) → `ready` / `failed`.
    The renderer waits on `core.status === 'ready'` before mounting
    React; failed surfaces the error + a reload / quit button.
  - `ai` — `pending` → `loading` → `ready` / `failed`. The renderer
    shows "AI 正在准备" in the AI pane area while `pending`;
    `failed` becomes a permanent banner until the user quits.
- Renderer subscribes via `app.startup.get()` (snapshot query) +
  `app:startup` event push. The pattern is "subscribe first, then
  read snapshot" — see `src/renderer/main.tsx` for the exact order.
- This split is the implementation of ADR-004 (Core / AI independent
  startup state) — see `docs/adr/`.

**Known issues.**

- Once `ai.status === 'failed'`, the renderer offers no in-session
  retry; the user must quit and relaunch. A "Retry AI" affordance
  is a candidate future feature.

**Target state.**

- ARCH-03 / I in the roadmap — first-paint performance and richer
  retry UI.

## 8. External SDK and JSON-RPC bridge

**Current state.**

- `src/main/sdk/sdk.ts` exposes `TodoListSdk` mirroring the IPC
  surface. `src/main/sdk/bridge.ts` exposes the same surface over
  JSON-RPC 2.0 (line-delimited, one JSON object per line) on a
  Unix socket (`/tmp/todo-list.sock`) or Windows named pipe
  (`\\.\pipe\todo-list`).
- The bridge starts ONLY when `SettingsStore.sdkBridge.enabled`
  is true AND a capability token exists (SEC-01). It is read at
  the same deferred phase as before (`markCoreReady()` + post),
  but the bootstrap body now early-returns with an info log when
  the flag is off. Toggling the flag in Settings takes effect on
  the next launch — the pane surfaces that explicitly.
- Each bridge request maps to a `TodoListSdk` call; streaming is
  not supported — consumers that need streaming should drive the
  AI pane via `ai.ask` IPC instead.

**SEC-01 — Capability token and access protection.**

When enabled, the bridge requires a capability token presented
on the FIRST line of every connection as a JSON-RPC extension
field (`{ "auth": "<token>" }`). The comparison uses
`crypto.timingSafeEqual` to avoid leaking token length / prefix
via timing.

Additional protections in `src/main/sdk/bridge.ts`:

- `MAX_LINE_BYTES = 1 MiB` — a single request line larger than
  this drops the whole connection (no resync).
- `RATE_PER_MINUTE = 600` — sliding-window per-socket limit
  (≈10 req/s sustained). Exceeding returns JSON-RPC code
  `-32005` (`rate_limited`).
- `ALLOWED_METHODS` — explicit list of accepted methods (data,
  not control flow). Unknown methods return `-32601`
  (`unknown method`).
- `audit()` writes a redacted log line per dispatch
  (`bridge: <phase> method=<m> bytes=<n> <ms>ms -> <ok|error>`).
  Params and the token itself are never logged.

The capability token is generated on first enable as 32 random
bytes encoded base64url (`src/main/settings/store.ts →
generateSdkToken`). Rotation is a separate IPC
(`app.sdkBridge.rotateToken`) that always disables the bridge;
the user re-enables afterwards. The token is treated as
sensitive but is NOT an API key — its sole purpose is
"distinguish a script the user trusts on the same machine from
anything else that managed to reach the local socket path".

**Known issues.**

- On Windows, the named-pipe path cannot be exposed across
  machines; same constraint as the older docs noted.
  Additionally the current code does NOT tighten pipe ACLs to
  user-level access; a future iteration should call
  `SetSecurityInfo` / `ConvertStringSecurityDescriptorToSecurityDescriptor`
  with a DACL scoped to the owner's SID.
- The bridge does not authenticate the caller beyond the
  capability token; any local process that reads the token out
  of the user's settings can impersonate. Acceptable for the
  current threat model (single-user desktop); a future
  iteration could use named-pipe impersonation on Windows /
  SO_PEERCRED on Linux to bind the socket fd to a real user.
- The rate limit is per-socket; a malicious client could open
  many sockets in parallel. The current limit is sized for
  honest script usage; a future hardening pass should add a
  process-wide counter.

## 9. Process exit / resource release

**Current state.**

- `app.on('before-quit', ...)` handler in `src/main/index.ts`
  prevents the default quit once and then runs an idempotent
  shutdown sequence: it closes the pet host, resets the AI runtime,
  flushes the pending task-directory auto-commit and destroys
  `CaptureController` and `TrayController`. The archive interval
  timer, the plan reminder and the JSON-RPC bridge are stopped by
  their own `before-quit` hooks.
- Tray close → window hides (production) or quits (dev) via
  `main.on('close')`. `window-all-closed` does not quit (the app
  lives in the tray until the user explicitly quits).
- The shutdown sequence is guarded by a single `shutdown` promise, so
  a second quit request cannot run it twice.

**Known issues.**

- If the renderer crashes before `before-quit`, the
  archive-interval timer is cleared but the bridge, tray, and
  capture hotkey may leak. We rely on OS-level cleanup; no
  `app.on('render-process-gone')` cleanup is registered.
- The plan reminder uses `Notification` plus an interval; if the
  interval is still pending when `before-quit` fires, the cleanup
  calls `planReminder.stop()` which clears it.

## 10. Renderer ↔ IPC end-to-end walkthrough

A `todo.create` round-trip — the simplest, complete path from
user action to on-disk projection — runs through:

1. User submits the form in
   `src/renderer/components/Composer.tsx`.
2. Composer calls `window.todoList.todo.create(input)` (defined in
   `src/shared/todo-list-api.ts`).
3. The preload bridge serialises that as
   `ipcRenderer.invoke('__todo_router__', 'todo.create', { input })`.
4. The router validates `'todo.create'` against
   `DECLARED_CHANNELS` in `src/shared/channels.ts` and dispatches to
   the handler registered in `src/main/ipc/todo-handlers.ts`.
5. The handler calls `repo.create(req.input)` →
   `src/main/files/todo-repo.ts`:
   - mints the task id and defaults `status` / `priority`,
   - validates `parentId` against the known tasks,
   - creates the task directory `todos/{idPrefix}-{slug}` and writes
     the task state into its `todo.json`,
   - fires the `onTagsAttached` hook so the tag service's
     `activateUsedNames` can fold the new names into the catalog
     (reviving retired ones).
6. The handler calls `md.writeBody(todo.id, '')` →
   `src/main/files/markdown.ts` to write the initial
   `progress.md`.
7. The handler calls `writeTodoJson(resolveTaskDir(todo.id), …)` to
   refresh `todo.json` in the per-task directory. The directory was
   resolved through `TaskDirectoryStore.resolve(todo.id)`, which
   reads the association from `todo.json`.
8. The handler broadcasts `app:data-changed { scope: 'todos' }` to
   every `BrowserWindow`. The renderer's `data-bus` bumps the
   `'todos'` counter; `useTodos` re-fetches; the new task appears.
9. The handler returns
   `{ ok:true, data: { id, todo } }` to the renderer; Composer
   navigates to the new task via `app:navigate`.

Throughout, no business rule sits in the renderer beyond
field-shape validation. The `todo.json` write is atomic (temp file +
rename), so a half-written task state is never read. The tag catalog
update runs synchronously after the task is written — a
catalog-write failure cannot corrupt the task.

## 10.1 Diagnostics bundle (OBS-01)

**Current state.**

- `src/main/diagnostics/bundle.ts` builds a redacted JSON snapshot
  in one synchronous pass: app version, OS / arch, data layout
  version (`DATA_LAYOUT_VERSION` constant), live startup-state snapshot
  (already redacted by `redactMessage`), provider name + model
  (NEVER the API key), task counts by status, data-dir sizes,
  `sdkBridge.enabled` flag (NEVER the token), and a 200-line / 32
  KiB tail of the recent log file with paths / keys / emails /
  base64-shaped blobs scrubbed.
- The renderer asks for the bundle via `app.diagnostics.export`,
  then writes it to a user-chosen path via
  `app.diagnostics.saveToFile` (which calls
  `dialog.showSaveDialog` from main and `writeFileSync`).
- `SettingsModal → 关于 → 「导出诊断包…」` is the only UI entry
  point. The default filename is
  `diagnostics-<ISO-timestamp>.json`.

**What is redacted.**

- API keys (custom-provider, provider-level).
- The bridge capability token (32-byte base64url).
- Absolute paths in Windows (`C:\…`) or POSIX (`/home/...`,
  `/Users/...`, etc.) form.
- Anything that looks like a long base64 blob (≥32 chars of
  `[A-Za-z0-9_-]`).
- Emails (`user@host`).

**What is NOT redacted.**

- Task titles / bodies / progress text — not included in the
  bundle. The bundle only has task *counts*, not task *content*.
- Drawing scenes — not included.
- AI conversation bodies — not included.
- Attachments — not included.

**Known issues.**

- The diagnostics module lives in `src/main/`. The renderer sees
  its shape via the mirror in `shared/ipc-schema.ts →
  DiagnosticsBundle` so the web tsconfig (which excludes
  `src/main/`) still type-checks. Drift between the two is not
  checked at compile time — a future iteration could export the
  shared interface as a structural type and have main assert at
  startup that the runtime object satisfies it.
- The bundle is generated synchronously; on a slow disk with
  a large log file the renderer may briefly block. 32 KiB is
  small enough that this is not yet a real problem.

## 10.2 Task health (QUALITY-01)

**Current state.**

- `src/main/health/rules.ts → runHealthRules(tasks, opts)` is a pure,
  deterministic, AI-free function that scans the task list once and
  returns a sorted `HealthIssue[]`. Six rules ship in v1:
  - `long_doing_no_progress` — `status='doing'` AND `updatedAt`
    older than 7 days (configurable).
  - `overdue` — `dueAt` before today AND status not done/cancelled.
  - `blocked_no_reason` — `status='blocked'` AND the body is empty
    or shorter than 10 characters.
  - `parent_done_child_open` — parent.status='done' AND at
    least one child.status NOT IN ('done','cancelled').
  - `progress_status_conflict` — status='done' AND progress<100,
    OR progress=100 AND status NOT IN ('done','cancelled').
  - `today_overload` — `planned_for = today` count > threshold
    (default 10).
- IPC channel `app.health.check` returns
  `{ issues: HealthIssue[], checkedAt: number }`. Renderer
  subscribes to `app:data-changed` and re-queries on receipt —
  no polling, no event channel from main.
- Settings → 健康 pane renders the issues with severity
  ordering (blocker → warn → info), colour-coded left borders,
  per-kind labels, and a count of implicated tasks. The pane
  is read-only — clicking a task id is a future "deep-link
  navigation" affordance (not in scope for QUALITY-01).
- Rules have a `now` injection knob so tests are deterministic.

**What QUALITY-01 deliberately does NOT do.**

- AI explanations / suggestions. AI-01 (P1) covers that as a
  separate layer; QUALITY-01 stays pure — it reads the task list,
  not a database — so the renderer can diff reports across time
  without an AI dependency.
- Automatic batch repair. The first version is report-only —
  "扫描 + 报告 + 跳转入口" 即可，"批量修复" 是后续版本的事。
- Per-task deep-link navigation. The pane surfaces the count
  + ids; clicking through to a specific todo requires App.tsx
  routing changes that intersect with `app.focus` and the
  existing hash-based navigation.

**Known issues.**

- The renderer mirror of `HealthIssueKind` in
  `shared/ipc-schema.ts` is a string-literal union, not a
  pinned structural type. Adding a kind requires editing both
  `src/main/health/rules.ts` and the mirror; the latter is
  the canonical type for IPC but the former is the canonical
  implementation. A future iteration could promote
  `HealthIssue` to a shared `interface` (mirror + assertion
  guard), like `DiagnosticsBundle` after OBS-01.
- `body` in rule 3 may include progress HTML; the 10-char
  threshold is a rough proxy for "has user-written content".
  A future iteration could look at the `progressLog` entries in
  `todo.json` for a more accurate "last user action" signal.

## 10.3 Data backup (REL-01 MVP-1)

**Current state.**

- `src/main/backup/backup-service.ts → createBackup(opts)` copies
  the user's data directory into a fresh timestamped folder. There is
  no database segment — everything is a plain file copy:
  - `<destDir>/<backupFolderName(now)>/todos/`, `drawings/`,
    `attachments/` — recursive copies via `fs.cpSync` with
    timestamp preservation. Each section is skipped if the source
    directory doesn't exist (legitimate fresh-install case).
    Task attachments travel inside `todos/{taskDir}/attachments/`.
  - `<destDir>/<backupFolderName(now)>/ai-workspace/conversations/`
    — the conversation list metadata and the session transcripts.
  - `<destDir>/<backupFolderName(now)>/config.json` — the user
    configuration file, which lives in `userData`, not in the data
    directory, but carries user data (app-link definitions).
  - `manifest.json` — redacted metadata: data layout version
    (`dataLayoutVersion`), app version, ISO timestamp, source
    basename (NOT absolute path), counts for todos / conversations /
    tags / attachments, sections-included flags, per-section byte
    sizes. `sections.aiSessions` is always `false`: the session
    transcripts travel inside `ai-workspace/conversations/`, they are
    not a separate section.
- IPC channels (added to `RUNTIME_CHANNEL_KEYS`, type-checked
  by ARCH-IPC-01's `_ExhaustiveCheck` guard):
  - `app.backup.chooseDest` — opens the OS folder picker;
    returns `{ canceled: true }` on dismiss, otherwise
    `{ canceled: false, path: <abs> }`.
  - `app.backup.create { destDir }` — runs the backup service,
    returns `{ path, manifest }` (mirror in
    `shared/ipc-schema.ts → BackupCreateRes`).
- Settings → 数据 → 数据备份 field exposes a single "立即备份…"
  button that calls `backupChooseDest()` then `backupCreate()`.
  On success the user sees the backup path + todo/conversation
  counts inline; on failure a localised message keyed off the
  typed `BackupError.code` (`source_missing`, `dest_missing`,
  `name_collision`, `copy_failed`, `backup_failed`,
  `internal_error`).
- `backupFolderName(now)` produces
  `todo-list-backup-YYYYMMDD-HHMMSS-XXXXXX` (local time + 6
  hex chars of `Math.random`). Stable for grep / sort, safe
  on Windows + POSIX shells (no spaces / colons / slashes),
  collision-resistant across milliseconds (16M-1 per second
  per single backup run).
- Manifest on disk is byte-equal to the IPC return value so
  the renderer can show a summary without re-reading.

**What REL-01 MVP-1 deliberately does NOT do.**

- Restore. The manifest is forward-compatible with restore
  (carries `dataLayoutVersion`, `counts`, `sourceDataDirName`)
  but no `app.backup.restore` channel exists yet. Users who
  need to roll back must do it manually for now: quit the
  app, move the current data directory aside, copy the backup's
  `todos/` + `drawings/` + `attachments/` +
  `ai-workspace/conversations/` back into the data directory,
  put `config.json` back into `userData`, restart.
- Delete. No `app.backup.delete`. Users rm -rf the backup
  folder manually. Tracked under REL-01 MVP-2 in the backlog.
- Auto-scheduled backup. The current build only ships a
  manual button. Cron-style scheduling needs settings +
  notification surface (PRODUCT-01 territory).
- Compression / encryption. Out of scope; raw file copy.
  Backups are user-readable and user-shareable.
- Cross-version compatibility check. The manifest carries
  `dataLayoutVersion` but restore will need a guard that refuses
  a newer-than-app manifest (future iteration).

**Failure modes (typed `BackupError` codes).**

| Code | Cause | UX |
| --- | --- | --- |
| `source_missing` | `<rootDir>` vanished (mid-recovery?) | 「源数据目录不存在」 |
| `dest_missing` | user-picked folder was deleted between picker and click | 「目标目录不存在」 |
| `name_collision` | `Math.random` collision (1 / 16M / second) | 「备份目录名冲突，请重试」 |
| `copy_failed` | `cpSync` partial failure (permission / read-only volume) | rendered with the cause in main logs only |
| `backup_failed` | the copy or the manifest write failed (disk full, sandbox restriction) | rendered with the cause in main logs only |
| `internal_error` | anything else | rendered with the cause in main logs only |
| `bad_request` | renderer passed empty `destDir` | 「请选择备份目录」 |
| `pick_failed` | `dialog.showOpenDialog` threw | rendered with the cause in main logs only |

On any failure the partial backup subfolder is best-effort
`rmSync`'d so the user doesn't see a confusing half-written
folder in the destination. A failed cleanup is itself
logged at warn (the user can manually remove it).

**Known issues.**

- The backup is a file-level copy taken while writers may still be
  active. Individual writes are atomic (temp file + rename), but a
  snapshot taken mid-write can mix an older and a newer file. A
  future iteration could quiesce the writers for the duration of
  the copy.
- `cpSync` for the file projections is synchronous and
  blocks the main process for the duration of the copy.
  A multi-gigabyte `attachments/` dir could freeze the
  UI for seconds. A future iteration could stream it via
  async `pipeline(source, dest)` chunks.
- The manifest stores `appVersion` for diagnostics but
  does NOT validate it on restore. A backup from a
  future app version would be accepted by a future
  restore path; MVP-1 doesn't ship restore at all so
  this is a documented gap, not a current bug.

## 11. Cross-references

- **Task creation / storage contract** —
  [`docs/task-creation-and-storage.md`](./task-creation-and-storage.md)
- **Operations** — [`docs/operations.md`](./operations.md) (storage
  locations, log files, recovery; updated alongside this file)
- **Architecture decisions** — [`docs/adr/`](./adr/)
- **Architecture improvement roadmap (forward-looking)** —
  [`docs/architecture-improvement-roadmap.md`](./architecture-improvement-roadmap.md)
  (this is a planning document; do not treat as current state)
- **Historical proposals** —
  [`docs/proposals/aipane-rendering-upgrade.md`](./proposals/aipane-rendering-upgrade.md)
  (superseded),
  [`docs/proposals/dsh-component-adoption.md`](./proposals/dsh-component-adoption.md)
  (in-flight, partial adoption)
