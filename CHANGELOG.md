# Changelog

All notable changes to todo-list are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.0] - 2026-11-13

### Changed

- **不兼容 1.x。** 2.0 删除了 SQLite 与全部迁移代码，不再提供从 1.x 升级的数据通道。
  1.x 的 `db.sqlite` 不会被读取也不会被删除（启动时打一条警告）。已经在 1.1.0 / 1.1.1
  上的机器（数据已是文件）原地可用。详见 [docs/releases/2.0.0.md](docs/releases/2.0.0.md)。
- 数据层只剩文件（ADR-008）：任务目录 + `todo.json`、对话目录 + `conversation.json` +
  `sessions/*.jsonl`、桌宠 `host.json` / `state.json`、用户配置 `config.json`。
- 备份 / 诊断包不再有「数据库」这一段；清单字段 `schemaVersion` 改为 `dataLayoutVersion`，
  取值来自新的 `DATA_LAYOUT_VERSION` 常量。
- 更正文档里关于自动更新的过时描述：自动更新自 1.0.0-rc22 起即已禁用，**没有更新提示
  是预期行为**，升级请手动下载安装包覆盖安装。

### Removed

- `src/main/db/` 整个目录：SQLite schema、v21 → v38 迁移链、遗留死表清理。
- 所有迁移模块：v1 磁盘布局搬迁、AI 存储搬迁、旧表 → 归档 JSON → 配置 / 文件的导入
  （对话、标签目录、应用链接、任务行、任务子数据）。
- 所有兼容回退路径：旧对话记录目录、旧 `pi-sessions`、旧 `dsh_attachments`、旧 `pet.sqlite`。
- `pet-agent` 包里的 `SqliteRepository`，以及宿主侧的 `better-sqlite3` 依赖 ——
  安装包不再携带原生 SQLite 模块。

## [1.1.1-rc3] - 2026-11-12

### Fixed

- 自动提交改走 git-history 的共享提交队列，不再自己 spawn git：先前那版绕开了文档版本历史用的那条串行队列，两边并发提交会抢同一个 `index.lock`，极端情况下有一边提交失败。顺带把退出前的最后一次提交并进应用既有的退出清理流程，不再单独挡一次退出。

## [1.1.1-rc2] - 2026-11-12

### Added

- 任务数据目录自带 Git 仓库时，应用写入后自动提交：新增任务、改状态、写进展文档、迁移改写 `todo.json` 之后，仓库会自己提交，不会长期停在脏状态。两个触发口 —— 递归监听文件变动（防抖后提交）与定时兜底（每 5 分钟检查一次，补上监听漏掉的改动），退出前再 flush 一次。目录里没有 `.git` 就完全不启用。

## [1.1.1-rc1] - 2026-11-12

### Fixed

- 修复老装升级后遗留数据库文件删不掉的问题：v33 退休死表时漏掉的 `memo_attachments` 会让「库里只剩 schema_meta」的判断不成立，库文件因此一直留着，每次启动都重新加载 SQLite。迁移收尾现在会主动退休所有残留死表（有内容的表先导出到 `migration-backups/leftover-tables-v38.json` 再删），随后整个库文件被删除。

> 已发布的 v1.1.0 二进制不含本修复（发布时它尚未合入）。v1.1.0 本身功能正常，只是老装升级后会多留一个不再使用的 `db.sqlite`；1.1.1-rc1 起彻底删除。

## [1.1.0] - 2026-11-12

### Changed

- 彻底去 SQLite：最后一张业务表（对话列表）随 v38 迁移搬进 AI 工作区，新装不再生成数据库文件，老装升级后旧库文件被删除。本版本仍携带迁移能力，下一版本起不再携带 SQLite 依赖。
- AI 工作区由 `dsh_workspace` 改名为 `ai-workspace`，升级时自动改名并保留用户文件。
- 对话列表与对话记录统一住在 `<workspace>/conversations/<id>/`：一份 `conversation.json` 记录列表元数据，`sessions/*.jsonl` 记录对话内容。
- 桌宠状态由 `pet.sqlite` 改为 `pet-agent/host.json` 与 `pet-agent/state.json`。
- 备份不再包含数据库文件，改为带上工作区里的对话，并在清单里报告对话条数。

## [1.0.0-rc29] - 2026-11-04

- AI 助手支持跟随待办切换专属对话，工具栏显示关闭、正在跟随和暂未跟随三种状态。
- 任务树支持不跟踪的分组、子分组和同级分组名称检查。
- 安全设置支持沙箱目录授权、执行检查和独立的 PowerShell 沙箱网络策略。
- 修复 AI 引导消息顺序、任务状态菜单对齐及目录选择。

## [1.0.0-rc28] - 2026-11-04

### Fixed

- Open the newly created drawing or Markdown document in the task workspace, including documents assigned a suffix to avoid name collisions.
- Scroll the tab strip to reveal the active document when tabs overflow.

## [1.0.0-rc27] - 2026-11-03

### Fixed

- Keep compact task actions within row bounds by removing inherited inline-size containment from their metadata line. Reveal existing SVG actions on hover, focus and selection without shifting the title.
- Reserve an equal expand-control slot for sibling leaves and branches, aligning status icons and titles and preserving their positions when a leaf becomes a parent.
- Keep the inline subtask input focused during saving, allowing consecutive child creation while preventing duplicate pending submissions. Preserve card-mode controls and persisted task relationships.

## [1.0.0-rc26] - 2026-11-03

### Added

- Select sandbox or direct PowerShell execution in settings. Direct commands use current-user filesystem/network permissions while application transports remain loopback-only; existing tool approval and read-only protections remain in force.
- Return immediate persisted manual automation run receipts and display real running, successful or failed outcomes on automation cards.

### Fixed

- Probe Windows support before attaching MXC's optional enumeratePaths filesystem capability. Preserve the original isolation tier, path allowlists and network denial on compatible hosts.
- Detect built-in Windows PowerShell when PowerShell 7 is absent and preserve Unicode commands/output, exit codes and process-tree timeout/cancellation.
- Execute saved automation instructions with scoped native Pi execution context. Fail unattended input/approval requests promptly, report unresolved tool failures, and preserve ordinary interactive Auto behavior.

## [1.0.0-rc25] - 2026-11-03

### Added

- Configure context-window and maximum-output token limits in model settings, separately for custom instances and built-in provider/model selections. Validate exact positive integers and preserve compatible defaults for existing installations.
- Persist Pi-native compaction start/end timestamps, outcomes and duration as display-only conversation entries, visible live and after history reload without adding them to model context.

### Changed

- Apply saved model limits to existing conversations before the next request and refresh Pi's native 20% compaction reserve so the status bar and 80% threshold use the same capacity.
- Place tool and reasoning disclosure chevrons immediately after their titles and remove the permanent status-bar compaction label.

## [1.0.0-rc24] - 2026-11-03

### Fixed

- Restore Pi native automatic compaction inside tool loops, after tool results and before the next assistant response. Remove application-owned detached summaries and user-boundary context replacement; delegate manual compaction, cut points, persistence and recovery to Pi.
- Report native compaction lifecycle and context usage without modifying Pi summary prompts, stream functions or retry control. Keep successful replies successful if subsequent threshold compaction fails.
- Prepare drawing arguments through Pi's native prepareArguments hook before generic union validation, using the same strict MCP schema and focused kind/path guidance.
- Preserve navigation to a newly created drawing while the mounted task's file list refreshes. Keep document toolbar controls inside the workspace when many tabs are open.
- Correct Excalidraw UI offsets from screen coordinates to embedded-editor coordinates so native fit-to-view does not collapse to 10% zoom or pan the diagram off screen.
- Guide drawing skills to submit topology to automatic layout before refinements, avoiding long manual arrow-coordinate calculations.

## [1.0.0-rc23] - 2026-11-03

### Added

- Show active conversation context usage, capacity, percentage, average token speed and compaction state in the application status bar.
- At 80% usage, summarize an immutable history prefix in the background. Keep the current tool loop unchanged and apply a ready summary at the next user-turn boundary, preserving all suffix messages and tool results.
- Generate progressive drawing operation references and examples from the shared schema, verify MCP/model schema equality, and check reference freshness before building.

### Changed

- Run the explicit allowlist of built-in drawing MCP operations without workspace approval prompts; preserve revision, argument, offline and native undo protections.
- Normalize pure numeric strings through the same drawing schema at every entry point; keep expression, range and unknown-field validation.
- Place assistant tool/reasoning disclosure chevrons at the trailing edge; animate live reasoning text and retain the latest tail in a ten-line scrolling viewport.
- Replace queue controls with shared SVG icons and remove redundant queue/send-mode hints.

### Fixed

- Surface empty/truncated model replies and history compaction failures instead of silently completing blank answers.
- Keep failed response details visible after history refresh and restart.
- Distinguish waiting, actual reasoning, retries and background work in the assistant UI.

## [1.0.0-rc22] - 2026-11-02

### Changed

- Use the current task document workspace for manual drawing tabs, AI activation and legacy links.
- Enforce loopback-only networking in Chromium and Node; preserve local AI/MCP while blocking public/LAN destinations, remote DNS, external browser navigation and redirects.
- Disable online updates in all builds and preferences; remove remote font loading and online drawing catalogs, publishing and social links.
- Keep shell commands inside the network-denying container even in full-access mode; fail closed if containment is unavailable.

### Added

- Topology-based complex drawing layout with branches, merges, feedback loops, orthogonal routes and labels.
- Shipped drawing skill with explicit canvas identity, verification and bounded recovery guidance.

### Fixed

- Record AI drawing mutations in native undo/redo and verify scene commits before saving.
- Refresh drawing tabs after deletion and improve assistant reasoning/tool/composer styling.

## [1.0.0-rc20] - 2026-10-31

### Added

- Offer a selection-anchored AI annotation composer, persistent per-drawing drafts and one batch submission through the assistant's ordinary-chat queue.
- Expose all 93 actions registered by Excalidraw 0.18.1 through native action discovery/execution, with typed form guidance, permissions, revision checks, deduplication and actual-state persistence.
- Open floating-task progress entry in a separate opaque window beside the task list, with usable minimum size and explicit save/cancel.

### Fixed

- Remove model-facing drawing_read and full-scene drawing_save tools; prohibit file/JSON fallback for drawing assistance.
- Support validated bound-text container IDs and horizontal/vertical alignment through official conversion and bindings.
- Wait for the target selection to commit before native actions, and await native paste/image/clipboard work before acknowledging completion. Failed clipboard copy cannot delete a cut selection.
- Keep nonserializable file-picker handles out of persisted drawing preferences and reject old-editor saves after the canvas closes.
- Preserve external request order during cold startup, retain annotation drafts on failed admission and queue batches while AI is busy.
- Do not display a stopping banner for an empty conversation.

## [1.0.0-rc19] - 2026-10-31

### Added

- Connect the embedded Excalidraw engine to DSH through the native MCP client and an authenticated local SDK Streamable HTTP server.
- Read live selection and unsaved elements; incrementally edit shapes and labels, connect existing nodes, inspect PNG snapshots and query operation outcomes.
- Synchronize manual text, style, geometry and selection changes into scoped DSH context before each model step, with editor-instance isolation and no extra AI turns.
- Add a visible AI-edit revert action with bounded checkpoints, scene-version conflict detection and durable save acknowledgement.

### Fixed

- Reject stale or invalid drawing batches before any mutation, and retain duplicate/late acknowledgements without replaying edits.
- Preserve pending manual autosave when an AI edit is rejected; keep unrelated elements, viewport and selection intact.
- Keep drawing action buttons above the interactive canvas and reachable in narrow layouts.
- Apply read-only, Auto and full-access policy to native drawing MCP tools, with localized summaries and readable recoverable errors.

## [1.0.0-rc18] - 2026-10-31

### Added

- Add an internal live drawing context bridge that reads unsaved elements, selected element IDs, viewport and a scene revision from the mounted Excalidraw editor.
- Route context requests to a single registered renderer and verify the responding renderer and drawing; report unavailable canvases and timeouts explicitly.

This release provides the context-query foundation. The DSH-to-MCP drawing transport, incremental edits and revert interaction remain in development.

## [1.0.0-rc17] - 2026-10-31

### Fixed

- Prevent delayed history responses from erasing live AI output; reconcile running state with the native agent and owned background jobs after reload.
- Wait for actual cancellation and persisted session events before reporting completion or loading history.
- Distinguish empty tool output, missing result records and interruptions; expose diagnostics for missing results and label background shell dispatches honestly.
- Show the native `todo_write` tool as “更新执行计划” with step progress.
- Include active subtasks and grandchildren in floating tasks, and use a native task context menu that remains complete at minimum window height.

## [1.0.0-rc16] - 2026-10-31

### Added

- Desktop notifications for tasks created by AI and automations, with click-through to the actual task.
- Independent floating-window visibility from the avatar, system tray and Windows taskbar menus, restored across startup.

### Changed

- Floating tasks use the available window height without a fixed row limit or scrollbar; align header icons and add task bullets.
- Move the compact task KV chapter between attachments and documents and label it “附加”.
- Use one compact conversation-history footer for pagination and archived conversations.
- Add Chinese labels, operation summaries and semantic icons for metadata, Skill and automation tools.

### Fixed

- Recognize native DSH creation results and suppress duplicate task notifications.
- Preserve floating-window geometry, transparency and always-on-top preferences when hiding and showing it.

## [1.0.0-rc11] - 2026-10-10

Bug-fix release. `1.0.0-rc10` was tagged before these two fixes landed, so its installer does not contain them — upgrade rather than reinstalling the same version.

### Fixed

- **Creating a drawing did not show up until you refreshed.** The drawing was written to the task folder and committed to git correctly, but the tab list is now derived from a directory scan, and the drawing handlers never broadcast the data-changed event that makes the list re-read. Renaming, deleting, and adding attachments had the same gap; all of them now refresh immediately.
- **The installed program was named `AI寰呭姙`.** The `productName` and `shortcutName` values in `package.json` had been mangled into mojibake, and electron-builder copied them verbatim, so the executable and the Start-menu shortcut came out garbled. The in-app name was always correct.

## [1.0.0-rc10] - 2026-10-09

User-visible changes since `1.0.0-rc9`. Theme: documents and drawings stop living in two places at once — the folder on disk is now the single source of truth, and every change to it is version-controlled.

**⚠️ Breaking for anyone upgrading an existing install:** schema migration v21 deletes the `task_documents` table. Links move into a new `todo_links` table (data is copied first, nothing is lost), and the per-document version history is re-keyed onto `(task, file name)`. Back up your data directory before the first launch.

### Changed

- **A drawing's or document's label *is* its file name.** Creating one now writes the file first; the label comes from the file that was actually created. `progress.md` is the single exception — it always means 进展, and never gets a `_1` suffix.
- **Creating a document never overwrites another.** If the name is taken you get `_1`, `_2`, and so on — `绘图.excalidraw`, then `绘图_1.excalidraw` — and that allocated name becomes the label too. The check considers files you added outside the app, so nothing you dropped into the folder gets clobbered.
- **The document list comes from the folder**, with a cache so it does not re-scan on every render. A new **refresh button** on the right of the tab bar clears the cache and re-reads, so files you created or deleted outside the app show up.
- **Every create, save, rename and delete is committed to git.** The commit covers the whole `todos/` folder, including empty documents, `todo.json`, thumbnails and deletions — previously only single-file saves were committed.
- **Attachment names keep their Chinese characters.** A file named 「设计稿-终版.png」 stayed that way on disk. Only genuinely risky characters are stripped now (Windows-illegal characters, control characters and `[]`); the old sanitizer turned the whole name into underscores, so you could not recognise your own files in the file manager.

### Fixed

- Renaming a document to a name that reduced to the name it already had (`A_B` → `A B`) silently renamed the file to `A_1`/`A_2`. The occupied-name check now excludes the document being renamed.

## [1.0.0-rc9] - 2026-10-09

User-visible changes since `1.0.0-rc8`. Theme: drawings stop losing their labels on disk — a drawing's file name now follows its label, the mapping lives in the database, and Ctrl+S saves instead of opening a "save as" dialog.

### Fixed

- **Drawings are saved as `绘图.excalidraw` instead of `untitled.excalidraw`.** The canvas autosave called `drawing.save` without a title, and the store read that as "clear the title" — so every stroke renamed the file to `untitled.excalidraw` and wiped the label. Saving a scene without a title now keeps the label and the file name. A new drawing defaults to the label `绘图`; a second untitled drawing in the same task becomes `绘图 2`. Renaming a drawing's label renames its file to match, and the mapping is recorded in `drawings.path` rather than re-derived from the title, so a file that can't be renamed is never silently orphaned. Existing drawings are reconciled once at startup, and drawings that used to share one file are split into independent files.
- **Ctrl+S saves the drawing.** It previously triggered Excalidraw's "save to active file" action, which opened a "save as" dialog for a document that already has a home in its task directory. It now saves through the same path as autosave and confirms with 「绘图已保存」.

## [1.0.0-rc8] - 2026-10-01

User-visible changes since `1.0.0-rc7`. Theme: the task list gets a real visual hierarchy and an empty state, the window becomes genuinely responsive instead of clipping, and the AI assistant learns to tell "that one's done" apart from "here's something new".

### Added

- **Task rows are cards, with level guides for subtasks.** Each row now reads as a distinct surface instead of a flat line, and nested subtasks draw a connector rail so the parent/child relationship is visible at a glance. Task colour customisation was removed — the card treatment plus the hierarchy rail carry the structure on their own.
- **Empty state for the task list.** A view with no matching tasks now says so instead of rendering a blank panel, so "nothing here" never reads as "the app failed to load".
- **Non-today tasks get their own section**, with view switching moved into a left-hand Activity Bar (renamed from ActivityBar in the same pass). Group collapsing was removed: the Sidebar is now the single place views are chosen, so the two competing mechanisms no longer fight each other.
- **AI assistant and task list collapse to a rail.** Narrow windows used to drop these panels entirely; they now shrink to a rail and stay reachable.
- **Image paste in the AI composer and in the progress/document editor.** Pasted images are stored as attachments and rendered in the preview (`attachment://` URLs resolve to `data:` URLs, which the previous preview did not handle).
- **Attachments can be renamed inline**, in the attachment panel, with the Markdown `alt` text kept in sync. Pasted files are named by timestamp rather than a counter.
- **Intent triage in the AI prompt.** Every turn is now classified before any tool call, so "搞定了 / 不用做了" closes the loop on an existing task via `todo.update` instead of creating a stand-in placeholder, while genuinely new work is created. Ambiguity is asked about rather than guessed.
- **New tasks land in the view's own group by default**, and selecting a subtask highlights only that subtask; AI-created tasks navigate straight to the detail panel.

### Changed

- **The window can actually get narrow.** `BrowserWindow` `minWidth` dropped to 720 so the responsive breakpoints are reachable at all, and the task list / AI assistant widths now scale with the window.
- **The delete-task hover tooltip drops from 5 minutes to 30 seconds.** Five minutes was long enough to stop reading as a response to the current action.
- **Group names unified to 「后续待办」 and 「全部待办」**, and the brand bar merged into the new-task row, leaving only 「收起」.

### Fixed

- **Task list column could not be resized.** Dragging the divider now works, and a regression test pins the column-width behaviour.
- **The status menu on bottom-row tasks overflowed the window** instead of flipping upward.
- **The 「全部」 view showed more than 「全部待办」.** It now shows only its own group.
- **Group header styles were missing**, leaving section titles flush against the panel edge.
- **16 main-process test suites crashed during collection.** The logger resolved its log path eagerly at import time, which threw before any test could run; the path is now resolved lazily.

### Removed

- **Per-task colour customisation**, superseded by the card treatment and hierarchy rail.

## [1.0.0-rc7] - 2026-09-23

User-visible changes since `1.0.0-rc6`. Theme: ship-blocking packaging fix (DSH runtime was failing to boot from the packaged installer because 12 transitive DSH peer packages were never copied into `app.asar`), plus a small "open log dir" affordance for bug reporting.

### Added

- **「打开日志目录」button in 设置 → 关于.** Sits right below the existing "导出诊断包" button. Opens the `userData` directory (the parent of `todo-list.log`, which also contains the SQLite db and sessions cache) in the OS file manager via a new `app.openLogDir` IPC. One click instead of guessing the path.

### Fixed

- **DSH runtime boot failed after install with eight `Cannot find package '@deepseek-ai/...'` errors.** Root cause: `electron-builder` only copies packages listed under `package.json → dependencies` into `app.asar`; transitive resolution only matters for *resolution*, not for *packing*. The concrete DSH sandbox / fs / shell / subprocess / spill packages were on disk (and most made it into the asar), but their abstract peer packages — `dsh-sandbox`, `dsh-fs`, `dsh-shell`, `dsh-subprocess`, `dsh-spill` — and the concrete `dsh-pwsh-local` backend (referenced by `dsh-pwsh-sandbox`'s static import but never declared in its `package.json` deps) were not. Promoting all 12 to direct dependencies fixes it; no network resolution needed since they were already in the pnpm store. Log evidence in `%AppData%\AI待办\todo-list.log`: `failed to import loader entry fs-sandbox (@deepseek-ai/dsh-fs-sandbox): Cannot find package '@deepseek-ai/dsh-fs' imported from ...\dsh-fs-local\lib\index.js` (and 7 sibling variants).

## [1.0.0-rc6] - 2026-09-21

User-visible changes since `1.0.0-rc5`. Theme: DSH AI assistant graduates from a chat surface into a workspace-aware agent — fs / shell tools under a sandbox, configurable permission presets, and attachments that no longer bloat the session log.

### Added

- **DSH AI assistant gains fs + shell tools.** The agent can now read, write, search and execute inside `<rootDir>/.todo-list/dsh_workspace/`, with a path-guard that hard-rejects any attempt to escape the workspace. A `permissions` cap system gates destructive operations.
- **Permission presets.** The AI pane surfaces a preset selector (`auto` / `standard` / `restrictive` / …) so the user picks the safety knob before the session starts. Default preset is `auto` (powered by `@nanmicoder/dsh-auto-mode`).
- **Tool call description cards.** Tool invocations now render the model's intent (one-line summary) in the AIPane, so the user knows *why* before approving.
- **"加入今日" toggle in the task detail panel.** Mirrors the list-row glyph; clicking it flips the task's `planned_for` to today (or back) without going back to the list.
- **Runtime log-level switch.** Settings → 日志 now toggles the level (`debug` / `info` / `warn` / `error`) without a restart; effective immediately via a logger re-init.
- **AI composer attachments via workspace paths.** Files picked from the `+` button (or pasted into the central Composer) are copied into `<rootDir>/.todo-list/dsh_workspace/inbox/` with a `c-<convId>-<ulid>-<basename>` filename and a sidecar JSON index; the prompt embeds the absolute path instead of the file bytes. No more 256 KiB hard cap, no more `text-only` filter — any MIME, any size, any binary.
- **AI-side full-chain logging.** HTTP / turn / stream / chunk / failure all log to `${userData}/todo-list.log` so a stuck turn can be reconstructed from the log alone.

### Changed

- **AI composer session log volume drops sharply.** Per-attachment prompt bytes go from O(file size) to O(filename) — a 5 MB screenshot that used to add ~7 MB to `session.jsonl.zstd` now adds ~80 bytes (one path reference + header).
- **AIPane "Stop" semantics.** Stop now reliably cancels the in-flight turn rather than freezing the previous turn mid-tool.

### Fixed

- **AIPane stuck on Stop during a pending user question.** The user-questions / user-approval signal handler now correctly tears down pending listeners so Stop no longer hangs.
- **Boot crash from a circular-import TDZ in the new logger.** The async/await pattern that briefly shadowed the top-level import is removed.
- **Tool failures now stop the wheel** instead of silently looping, so the user gets a chance to recover rather than watching it retry.
- **Markdown editor view mode + font size restored** after the document reopens.
- **Task row active state** now shows a visible left-border accent (was rendering as `transparent` against dark backgrounds).
- **Updater ESM-mode `require` bug** and 5 pre-existing test flakes resolved.

## [1.0.0-rc5] - 2026-09-17

Aggregate entry capturing every user-visible change since the 0.1.0
baseline. The internal `rc1`/`rc2` tags were pre-release drafts and
were never published externally; `rc3`/`rc4`/`rc5` are the real
release markers. Compared with 0.1.0:

### Added

- **Splash + startup state machine.** A non-React splash paints before
  the bundle downloads; React mounts once `core.status === 'ready'`.
  Two independent components (`core`, `ai`) drive phased startup logs
  (`startup[core]`, `startup[ai]`) in `${userData}/todo-list.log`.
- **Subtask support.** Every task can declare a `parentId`; the repo
  rejects cycles, soft-delete cascades to the whole subtree, and the
  child list query (`TodoFilter.parentId`) backs the new sub-task UX.
- **5-tier priority.** Replaced the legacy "无" / four-tier scale with
  `very-low / low / medium / high / very-high` (required field; DB
  schema v18 migrates historical `'none'` rows to `'low'`).
- **Tag catalog in SQLite.** Tags now have a per-name colour registry
  (`tag_catalog`) with rename / merge / scan-cleanup; the legacy
  `settings.tags` field is imported once at boot and then ignored.
- **JSON-RPC bridge (SEC-01).** Off by default; when enabled, exposes
  `TodoListSdk` over Unix socket / Windows named pipe, guarded by a
  capability token (first line of every connection).
- **AI init-failure in-session retry (UX-01).** The AI pane now offers
  a "重试" button on `ai.status === 'failed'`; `SettingsModal` also
  auto-fires `app.startupRetry('ai')` when a provider / API key /
  custom-provider save corrects the configuration.
- **Task health check (QUALITY-01).** Read-only sweep exposed in
  设置 → 健康: surfaces orphan / stale / inconsistent rows with
  severity-ordered issues; no auto-repair.
- **Search command palette (SEARCH-01).** `Cmd/Ctrl+K` multi-select
  results, bulk priority / tag / date / status / "加入今日" /
  push-as-AI-context actions, all routed through `todo.batchUpdate`.
- **Exportable diagnostics bundle (OBS-01).** 设置 → 关于 →
  「导出诊断包…」 writes a redacted JSON snapshot (app / OS /
  schema versions, startup state, provider name + model only,
  task counts, data-dir sizes, last ~32 KiB of log) for bug
  reports.
- **Auto-update enable / disable toggle.** Per-user kill-switch in
  设置; default behaviour unchanged (checks the GitCode Releases
  feed declared in `package.json → build.publish`).
- **Collapsible 今日待办 / 全部任务 sections** (3fc84d1).
- **DSH warm-up behind the splash.** STARTUP-DSH-001 waits for the
  local Cordis boot to finish; STARTUP-AI-ASYNC-002 relaxes the gate
  to `core.status === 'ready'` only and runs DSH in the background
  behind an AIPane loading overlay — measured ~22 s cold-boot window
  on Windows is no longer blocking.
- **Bilingual README** (e6a4ceb): the top-level README now ships in
  English and 中文 side-by-side.
- **AGENTS.md + task-creation-and-storage.md** (51242a8): a fast
  contributor guide for AI coding agents and the authoritative
  task-creation / storage contract.
- **CodeGraph baseline for AI agents** (ff033a4): the `.codegraph/`
  index plus the mandatory `rg` cross-check workflow are documented
  in `docs/code-exploration.md`.
- **Architecture baseline doc** (98da613): `docs/architecture.md`
  describes the source-of-truth wiring (Current / Known issues /
  Target state) and links the ADRs.

### Changed

- **DSH integration is real.** The previous "in-process shim" has
  been replaced by the upstream `@deepseek-ai/dsh-*@0.1.5-rc.2`
  packages plus `@earendil-works/pi-ai`. `container.ts` returns a
  tiny eager `{ health, models }` handle; the real agent loop lives
  in `dsh-runtime.ts` and is built lazily on the first `ai.ask`.
  No call sites needed to change because every consumer goes through
  `DshContainer` / `getDshRuntime()`.
- **DSH LLM adapter** now wraps the upstream `PiAiAdapter` from
  `@deepseek-ai/dsh-llm-pi-ai` instead of hand-rolled OpenAI /
  Anthropic SSE parsers. Settings-driven provider / model selection
  covers `deepseek`, `openai`, `anthropic`, `ollama`, and `custom`.
- **AIPane tool-call rendering** gained an explicit lifecycle
  (`missing-call` / `missing-result` / `done` / `error` / `stopped`)
  and a JSON / plain text toggle for input & output.
- **JSON-RPC bridge** is the single external surface; streaming
  events still flow through `ai.ask` IPC for in-app consumers.
- **Cordis / DSH boot diagnostics**: `boot-probe.ts` records
  per-phase timings and event-loop latency histograms.

### Fixed

- AIPane: composer streaming, pane drag, new-conversation flow,
  history menu, smooth sticky "current question" banner, 14 px
  assistant markdown, auto-follow hook with sticky-to-bottom
  semantics, blank-bubble skip when assistant text is empty.
- Settings: 任务配色 — multiple presets with the same name can now
  be selected independently, and the built-in 「无 / 低」 presets
  share a colour.
- Inbox: attachments listed in upload order; 链接 / 附件 layout
  compacted.
- Distribution: declared DSH runtime deps, excluded sharp / ripgrep
  platform binaries not used on the target platform, pinned Windows
  platform binaries as `optionalDependencies`, repaired DSH runtime
  boot by listing transitive deps, forced the npmmirror Electron /
  electron-builder mirrors via `cross-env`, resolved `cordis.yml`
  via `process.resourcesPath`, made the IPC register idempotent.
- CSP now allows the `attachment:` scheme so pasted progress images
  load in the renderer.
- Settings save failures surface a toast instead of a silent
  success.
- `progress.md` save flow no longer races the per-write
  burst-merge window in `progress_log`.
- **Markdown editor view mode persists.** Toggling the 全屏 / 取消全屏
  on the task detail DocumentsView unmounts and remounts the whole
  editor tree (TodoEditorPane → FullscreenDoc), which used to drop
  the 编辑 / 预览 / 分屏 selection back to `编辑`. The mode is now
  persisted to `localStorage` (`todo-list.mdView`) so it survives both
  the fullscreen transition and an app restart.
- **Document MD preview no longer inherits the AI-chat font shrink.**
  Earlier the AIPane's 14 px assistant prose was implemented by
  re-pointing the global `--dsw-font-markdown-*` tokens in
  `gradient-shadow-text.css` `body { }` down to 14 px, which also
  shrank the MarkdownEditor preview used by DocumentsView. Reverted
  the global tokens to their figma defaults (16 px base, 24 / 22 /
  20 / 16 px for h1–h4) and restored the `.aipane__body` scoped
  override so only the chat stream stays at 14 px.

### Removed

- **In-process DSH shim** (the `bootShim()` / `loadRealDsh()` pair
  and the `tools.ts` registry). Replaced by `registerDomainTools`
  in `src/main/dsh/dsh-runtime.ts`.
- **Hand-rolled OpenAI / Anthropic SSE parsers** in
  `src/main/dsh/http.ts`. Replaced by the upstream `PiAiAdapter`.
- **Legacy flat-file storage layout** (v1). The `todos/<id>.md`
  flat layout was migrated to the per-task directory layout
  (`{storage_dir}/`) backed by `TaskDirectoryStore`.

## [0.1.0] - 2026-09-07

### Added
- Initial release: AI-native Electron TODO list built on DeepSeek Harness (DSH).
- Quick capture window (`Ctrl+Shift+T`) with global hotkey and tray menu.
- Markdown content per TODO with auto-history and one-click restore (kept to last 20 versions).
- Excalidraw drawings attached to TODO with thumbnail strip and bidirectional navigation.
- DSH in-process Cordis container with `todo.*` / `content.*` / `drawing.*` tools.
- Three-tier permission system: auto / notify+undo / block, surfaced via undo toasts.
- AI chat pane with streaming tokens, tool calls, and `ai:stream` events.
- Stats pane (totals, completion rate, AI spend).
- Single-instance lock, system tray, auto-updater (electron-updater + GitHub Releases).
- External JSON-RPC bridge over Unix socket / Windows named pipe.
- WCAG 2.2 AA contrast tokens (computed via Python — see `openspec/changes/todo-list-desktop/ui-wireframe.md`).
