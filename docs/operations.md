# Operations

How **AI待办** behaves on real hardware, how to recover from
problems, and where to look when things go wrong. This document
covers *runtime* concerns only; the structural picture is in
[`docs/architecture.md`](./architecture.md).

## Logging

Logs go to:

- stdout in dev (terminal that launched the app),
- `${userData}/todo-list.log` always (no built-in rotation;
  the file is appended to via `appendFileSync` from
  `src/main/logger.ts`).

The threshold defaults to `info`. To debug:

```ts
import { logger } from './logger';
logger.setThreshold('debug');
```

Phase timings written by `src/main/startup-state.ts` show up as
`startup[core]: <label> @ <Nms>` / `startup[ai]: <label> @ <Nms>` lines
on boot, and are the first place to look when a cold start feels
slow.

## Storage locations

Electron resolves `app.getPath('userData')` against the
`APP_USER_MODEL_ID` declared in `src/shared/constants.ts`
(`com.todolist.app`). On a typical machine:

| Platform | `userData` (= config + log) | Default `dataDir` (= DB + files) |
| -------- | ---------------------------- | -------------------------------- |
| Windows  | `%APPDATA%/todo-list`        | `%APPDATA%/../.todo-list`        |
| macOS    | `~/Library/Application Support/todo-list` | `~/.todo-list`         |
| Linux    | `~/.config/todo-list`        | `~/.todo-list`                    |

The data directory can be moved via
`settings.chooseDataDir` in the Settings panel; the config path
in `userData` stays stable so it survives a data-dir relocation.

Inside the data directory:

```
.todo-list/
├── db.sqlite                  1.1.0 起不再有：数据全部住在文件里。
│                              升级时若发现旧库，迁移完会被删除。
├── config.json                NOT HERE — config lives in userData. (Legacy
│                              mention below.)
├── todos/                     task data — one directory per task.
│   │                          If this directory is a Git repo, the app
│   │                          commits changes automatically after writes
│   │                          and every few minutes as a fallback.
│   └── {storage_dir}/
│       ├── todo.json
│       ├── progress.md
│       ├── {noteSlug}.md
│       ├── {drawingSlug}.excalidraw
│       ├── thumbs/{drawingId}.thumb.png
│       └── attachments/{attachmentId}-{filename}
├── ai-workspace/              AI 工作区（对话列表 + 对话记录 + 图片）
│   ├── conversations/{base64url(id)}/
│   │   ├── conversation.json   对话列表元数据
│   │   └── sessions/*.jsonl    对话记录
│   └── images/                内容寻址图片
├── pet-agent/                  桌宠状态（host.json / state.json）
├── drawings/                  (per-drawing files mirrored for older
│                              tasks; new tasks use the per-task
│                              `drawings/` subdir)
├── inbox-attachments/         pending clipboard / drag-drop stash
└── dsh-sessions/              LEGACY AI conversation JSONL history —
                               kept only as a read fallback when the
                               workspace has no transcript for a
                               conversation. New records live in
                               ai-workspace/conversations/*/sessions/.
```

Inside the user directory:

```
todo-list/                    ← userData, app-id-stamped
├── config.json                SettingsStore output (apiKey lives here)
└── todo-list.log              logger output
```

> **Why both `userData/config.json` and `dataDir/`.** Settings
> (provider, API key, hotkey, theme, custom providers) live in
> `userData` so the data directory can be relocated without losing
> credentials. The DB and the per-task files live in the data
> directory so they can be backed up as one unit. The previous
> architecture doc claimed `config.json` sat inside the data
> directory — that has not been true since the v15 layout split.

## Backups

Since v1.1.0 there is no database: the files in the data
directory are the source of truth, and the backup service copies
them as one unit (tasks, documents, workspace conversations and
user configuration). To back up: stop the app, copy the entire
data directory. Restore: copy back, restart. A running copy of the
app will pick up the moved data directory on the next launch (the
path is read from `config.json` at boot).

The config file in `userData` is the only piece that lives
elsewhere; back it up separately if you also want to preserve
provider credentials and capture hotkey.

## Updating

**Auto-update is disabled.** It was removed together with the offline
policy in 1.0.0-rc22: the app never loads `electron-updater`,
`package.json` has no `build.publish` entry, and the `autoUpdate`
setting is forced to `false`. `src/main/updates/updater.ts` is a
compatibility stub — `setUpAutoUpdater()` returns false and
`checkNow()` throws "自动更新已禁用，请使用离线安装包升级。" The
renderer side (`SettingsModal → 关于 → 更新`) shows the same
message, so **no update prompt is the expected behaviour**, not a bug.

Upgrading is manual: download the installer from
`https://gitcode.com/ai-sea/ai-todo-list/releases` and install over
the existing version. `SHA256SUMS.txt` is there to verify the
download (`sha256sum -c SHA256SUMS.txt`, or PowerShell's
`Get-FileHash`). `latest.yml` and `.exe.blockmap` are historical
`electron-updater` artefacts that no program reads any more — they
stay in the asset set so every release has the same shape.

If a release breaks on first boot, downgrade by replacing the
installed `out/` directory with a known-good build and relaunching.
The data directory survives the swap.

## Performance

The hot path is the task list view. Since v37 the task list
is read from the per-task `todo.json` files (no database, no FTS5
index): `TaskRepo.list` scans the task directories, excludes
deleted tasks unconditionally, and excludes archived tasks unless
the filter opts in. Full-text search walks the document bodies on
disk on demand.

For very large libraries (currently no `react-window` switch —
the list renders all rows) the cold path is dominated by DSH boot.
See `startup[ai]` log lines and ADR-004.

## Known limitations

- The capture window does not HMR. Restart it manually when
  iterating on `src/renderer/capture.tsx`.
- The JSON-RPC bridge uses a Unix socket which means it only works
  on the same machine. Remote access requires exposing the socket
  via the user's own forwarding; Windows named pipes cannot be
  shared cross-machine. Use the IPC surface from another
  renderer if you need cross-window control.
- The JSON-RPC bridge is OFF by default (SEC-01). To enable it,
  open 设置 → 外部访问 → 「外部脚本 / 插件访问」 → 启用，
  copy the displayed capability token, then send it on the
  first line of every connection as `auth: "<token>"`. Toggling
  takes effect on the next application launch. The bridge log
  line `bridge: <phase> ...` (under `${userData}/todo-list.log`)
  is the source of truth for "who connected when and how many
  calls they made"; it never includes params or the token.
- To attach a redacted diagnostics snapshot to a bug report,
  open 设置 → 关于 → 「导出诊断包…」(OBS-01). The resulting
  JSON file contains app / OS / schema versions, startup state,
  provider name + model (no key), task counts, data-dir sizes
  and the last ~32 KiB of the log file (with paths / keys /
  emails scrubbed). It does NOT include task bodies, drawing
  scenes, AI conversations or attachments.
- The 设置 → 健康 pane (QUALITY-01) runs six deterministic rules
  every time `app:data-changed` fires. The pane surfaces issues
  with severity ordering (blocker → warn → info). It is
  read-only by design — automatic repair is intentionally out of
  scope to keep the layer AI-free and testable.
- The command palette (Cmd/Ctrl-K, SEARCH-01) lets you multi-select
  TODO results and apply bulk actions without leaving the keyboard:
  status changes, priority bumps, "加入今日", or push the selection
  as AI context for the next prompt. All bulk actions reuse
  `todo.batchUpdate` — there is no second write path.
- DSH boot is best-effort: a failed boot surfaces as
  `ai.ask → dsh_unavailable` and is visible in the AI pane as a
  non-blocking banner. The rest of the app stays usable.
- The splash no longer waits for the LOCAL DSH bootstrap
  (STARTUP-AI-ASYNC-002 supersedes STARTUP-DSH-001's gate). The
  new splash exit condition is `core.status === 'ready'` only;
  the DSH cold-boot happens in the background behind the
  AIPane "正在启动 AI 助手…" overlay. On a cold Windows
  install the user lands in the task list within ~1 s of core
  becoming ready while DSH continues to warm up — measured at
  ~22 s before this change, of which the splash used to wait
  for the entire duration. If the boot ever flags Windows
  "未响应" again the relevant evidence is the
  `startup[ai]: DSH boot …` log line in
  `${userData}/todo-list.log`, which records both the
  sub-phase timing AND the main-process event-loop latency
  (max / p99 / p95 / mean / samples) collected via
  `node:perf_hooks.monitorEventLoopDelay`. A `max > 5000ms`
  in that line is the signal that the boot is blocking the
  IPC handler queue for seconds at a time and needs the
  utility-process / worker-thread isolation follow-up. The
  warm-up itself still performs no network requests, no
  API-key checks, no `/models` calls — those live in the
  `ai.ask` per-request path.
- Orphan-session migration runs synchronously inside the boot
  body AFTER `warmupDshRuntime` resolves, reusing the live
  runtime's persistence facade. There is no second Cordis
  boot for migration; the `boot('todo-list-migrate', ...)`
  path that existed before STARTUP-DSH-001 is gone.
- The renderer preload runs with `sandbox: false`. This is
  documented in `createMainWindow()` and is required by the inline
  splash script in `index.html`.
- Manual backup creation lives in 设置 → 数据 → 数据备份
  (REL-01 MVP-1). The button copies the live SQLite DB + the
  durable file projections (todos/ + drawings/ + attachments/)
  into a unique timestamped subfolder under a user-chosen
  destination. DSH session logs are excluded (regenerable +
  contain user prompts). Restore + delete + auto-scheduling
  are scoped for the next iteration. The on-disk manifest
  (`<backup>/manifest.json`) carries no absolute paths and no
  API keys so it's safe to share when filing a bug report.
- **Auto-update is disabled** — it was removed together with the
  offline policy in 1.0.0-rc22. The app never loads
  `electron-updater`, `package.json` carries no `build.publish`
  entry, and the `autoUpdate` setting is forced to `false`.
  `src/main/updates/updater.ts` is a compatibility stub:
  `setUpAutoUpdater()` returns false, `checkNow()` throws
  "自动更新已禁用，请使用离线安装包升级。", and the renderer
  side (`SettingsModal → 关于 → 更新`) shows the same message.
  Upgrading is manual — download the installer from the releases
  page and install over the existing version.
- Release flow is manual (GitCode releases are not an
  S3-compatible store, so electron-builder's automatic
  `--publish always` cannot upload assets there): build the
  binary locally (`pnpm dist:win`; the build itself defaults to
  `--publish never` and never tries to PUT); tag `v<version>`;
  then create the GitCode release and upload
  `ai-todo-list-Setup-<version>.exe` (asset name is governed by
  the `artifactName` template), its `.exe.blockmap`, a
  `latest.yml` and a `SHA256SUMS.txt`. The last two are
  historical `electron-updater` artefacts — no program reads
  them any more — but they stay part of the asset set so every
  release has the same shape, and `SHA256SUMS.txt` lets the user
  verify the download. `node scripts/generate-latest-yml.mjs
  <path-to-installer-exe>` and `node
  scripts/generate-sha256-sums.mjs dist` produce both; `node
  scripts/publish-gitcode-release.mjs --tag v<version> --notes
  <file> --assets <files>` creates the release and uploads the
  assets in one go.
- `pnpm dist` (electron-builder) emits three classes of
  warnings that look like errors but aren't:

  1. **"duplicate dependency references"** — `dsh-base` /
    `dsh-app-boot` declare cordis plugins both as direct deps
    and as peer deps. The lockfile stores both copies because
    each is referenced by a different parent. **Do not
    deduplicate** — removing the top-level entries will break
    the `cordis` plugin loader. Electron-builder proceeds; the
    shipped app is not affected.

  2. **"platform-specific optional dependencies not bundled"** —
    pnpm 10+ does not install transitive platform binaries
    for the host's OS family. For Windows distribution we list
    `@img/sharp-win32-x64`, `@koromix/koffi-win32-x64`, and
    `@vscode/ripgrep-win32-x64` under `optionalDependencies` in
    `package.json` so they're guaranteed to be present at
    dist time. When adding macOS / Linux targets, append the
    matching `@img/sharp-{darwin,linux,libvips-*}`, `@koromix/
    koffi-{darwin,linux,freebsd}*`, and `@vscode/ripgrep-{darwin,
    linux}*` packages with the same versions that the transitive
    DSH deps pin. The `@deepseek-ai/node-addon-system-*` family
    is deliberately NOT listed because the Windows variant
    isn't published (Win ships the prebuilt binary from
    `dsh-base`).

  3. **"missing optional dependencies"** — entries like
    `@img/sharp-freebsd-wasm32` or `fsevents` that the DSH
    dependency graph declares but which have no Windows build.
    These never affect Windows distribution; ignore.
