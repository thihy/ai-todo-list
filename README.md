# AI待办 · AI-native desktop TODO list

> [English](#english) · [中文](#中文)

---

## English

> An AI-native desktop TODO list built on top of the Pi coding-agent SDK — the agent runtime is the real `@earendil-works/pi-coding-agent` stack running in-process in the Electron main process, not a shim. Capture fast, organize freely, write Markdown notes, sketch on Excalidraw, and ask the assistant directly — all inside one Electron app.

![status](https://img.shields.io/badge/status-RC_1.0.0--rc7-yellow)
![electron](https://img.shields.io/badge/electron-33-47848F)
![pi](https://img.shields.io/badge/Pi_SDK-0.85.1-blue)

### Highlights

- **Quick capture** — global hotkey `Ctrl+Shift+T` opens a small always-on-top composer. Drop a line, press `Ctrl+Enter`, back to whatever you were doing.
- **Markdown per TODO** — each TODO carries a full Markdown body with up to 20 historical versions, one-click restore. Every task lives in its own on-disk directory, so attachments, drawings and notes stay co-located.
- **Excalidraw sketches** — attach drawings to any TODO; thumbnails show up in the editor and open in a dedicated pane. Fonts are bundled locally.
- **Subtasks & Today view** — break a TODO into inline subtasks; the Today view splits planned vs. overdue and offers an AI guide for what to do next.
- **Command palette** — multi-select tasks from the palette and run batch actions (priority, tags, dates, delete) without touching the mouse.
- **Links with auto-fetched metadata** — paste a URL and the title + meta description are fetched automatically.
- **AI-native** — built **on top of** the Pi coding-agent SDK, not bolted on. `todo_*`, `content_*`, and `drawing_*` are first-class agent tools; the agent reads, drafts, and updates your work like a teammate. Three-tier permission (auto / notify+undo / block) decides what it can do without asking. Tool-call input/output can be toggled between JSON and plain text.
- **Task health check** — a report-only health sweep flags stale, orphaned, or inconsistent tasks and suggests fixes; no mutation without your approval.
- **Privacy-safe diagnostics** — export a diagnostic bundle with secrets redacted, for sharing bug reports.
- **No telemetry** — your API key, your data, your disk. The JSON-RPC bridge (Unix socket / Windows named pipe) is **off by default** with access protection, and is the only external surface.

### Quick start

```bash
pnpm install          # .npmrc enables shamefully-hoist + auto-install-peers
node resources/build-tray-icon.mjs
pnpm dev
```

The app launches with an empty data directory under your platform's userData directory. Drop your DeepSeek API key into **Settings → DeepSeek API Key**, pick a model, and ask away.

> ### ⚠️ 2.0 不兼容 1.x
>
> 2.0 删除了 SQLite 与全部迁移代码。**没有从 1.x 升级的数据通道** —— 1.x 的
> `db.sqlite` 不会被读取，也不会被删除（启动时会在日志里警告一次）。
> 已经在 1.1.0 / 1.1.1 上的机器（数据已经是文件）原地可用；更早的 1.0.x 需要
> 先在 1.x 里导出 Markdown 内容。详见 [docs/releases/2.0.0.md](docs/releases/2.0.0.md)。

### Build & ship

```bash
pnpm build            # produce out/ via electron-vite
pnpm typecheck        # tsc --noEmit across the three projects
pnpm test             # vitest run (unit + bridge + skills)
pnpm e2e              # playwright (requires pnpm build first)

pnpm dist             # electron-builder, native target
pnpm dist:win         # NSIS installer + portable
pnpm dist:mac         # DMG (x64 + arm64)
pnpm dist:linux       # AppImage + .deb
```

A successful dev boot is not sufficient to prove the packaged app works: pnpm can supply automatically installed peer dependencies that the packager omits. Every runtime peer the app needs must be declared in the app's production dependencies and included in `pnpm-lock.yaml`.

### Architecture

```
┌─────────────────────── Renderer (React 18 + TS) ───────────────────────┐
│   Sidebar  │  TODO List  │  Editor (Markdown + Drawing)  │  AI Pane   │
│                       ▲ window.todoList.* (contextBridge)             │
└───────────────────────┼────────────────────────────────────────────────┘
                        │ validated IPC router (packages/desktop/app/main/ipc/router.ts)
┌─────────────────────── Main Process ───────────────────────────────────┐
│  ipc/router ─ todo/content/drawing/inbox/settings/ai handlers         │
│       │                                                               │
│       ├── files/TodoRepo ─┐                                           │
│       ├── files/MD  ─────┴── Markdown files + task dirs                │
│       ├── files/Drawings (JSON scenes + thumbs)                       │
│       │                                                               │
│       └── ai/runtime ── AIRuntime contract + policy + history         │
│              │                                                        │
│              └── ai/sdk-runtime ── Pi coding-agent SDK session        │
│                     ├── ai/sdk-domain-tools (todo_*, content_*, …)    │
│                     ├── ai/sdk-tools (Pi native fs / search / shell)  │
│                     └── ai/endpoints (deepseek/openai/anthropic/ollama/custom)
└───────────────────────────────────────────────────────────────────────┘
                        ▲
                        │ JsonRpcBridge (Unix socket / named pipe, off by default)
                        │
        ┌───────────────┴───────────────┐
        │   External scripts / plugins   │
        │   $ echo '{"jsonrpc":"2.0",    │
        │   "id":1,"method":"todo.list", │
        │   "params":{}}' | nc -U …sock  │
        └────────────────────────────────┘
```

### AI runtime integration model

The agent runtime is the real `@earendil-works/pi-coding-agent` stack
(`0.85.1`, alongside `pi-ai` and `pi-agent-core`), imported via
`npm` and driven directly inside the Electron main process — there is
no shim, no external harness container, and no stdio bridge. The
dependency is declared in `package.json` and pinned in
`pnpm-lock.yaml`.

#### Contract and implementation

- `packages/desktop/app/main/ai/runtime.ts` owns the contract: the `AIRuntime`
  interface, `AIRuntimeDeps`, the `getAIRuntime()` /
  `peekAIRuntime()` / `warmupAIRuntime()` /
  `resetAIRuntimeForRetry()` lifecycle, `foldHistory()` and the
  policy helpers (`handlePreExecute()`,
  `decideMutatingToolGate()`, `grantSessionTool()` /
  `revokeSessionTool()`).
- `packages/desktop/app/main/ai/sdk-runtime.ts` implements it.
  `createSdkRuntime(deps)` builds one `AgentSession` per
  conversation through `createSdkSession()`
  (`packages/desktop/app/main/ai/sdk-session.ts`), whose `cwd` is the AI workspace
  and whose `agentDir` is `<workspace>/.agent`. The application
  system prompt comes from `resources/ai/system-prompt.md`.
- Tools are assembled from four places: Pi's native filesystem,
  search and shell tools (`packages/desktop/app/main/ai/sdk-tools.ts`), the
  application's own domain tools (`packages/desktop/app/main/ai/domain-tools.ts`,
  wired through `sdk-domain-tools.ts`), the live-drawing MCP tools
  (`sdk-drawing-tools.ts`) and background job tools
  (`sdk-background-tools.ts`).
- `packages/desktop/app/main/ai/endpoints.ts` resolves the provider
  (`deepseek` / `openai` / `anthropic` / `ollama` / custom) and
  `packages/desktop/app/main/ai/pi-model.ts` turns it into a Pi model.

Conversation transcripts live in
`packages/desktop/app/main/ai/sdk-session-storage.ts`: one directory per conversation
under `<workspace>/conversations/<base64url(id)>/`, with
`sessions/*.jsonl` holding the record and `conversation.json`
holding the list metadata.

The renderer never touches `window.todoList.ai.*` IPC differently
because of this split — the contract is the same either way.

#### Three permission tiers

The host owns the tier classification in
`packages/desktop/app/shared/permission-tiers.ts`. Every tool registered by
`registerDomainTools` is gated through `tierFor(toolName)` before it
runs:

| Tier         | Example tools                    | UI                                  |
| ------------ | -------------------------------- | ----------------------------------- |
| auto         | `todo_list`, `content_readBody`  | runs silently                       |
| notify-undo  | `todo_update`, `content_writeBody` | 8-second undo toast                |
| block        | `todo_delete`, `content_restoreVersion` | explicit confirmation dialog    |

See `packages/desktop/app/main/ai/domain-tools.ts` (`registerDomainTools`) and
`docs/adr/006-json-rpc-bridge-capability-token.md` for the
external-script side of the same gate.

### Security

- `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false` everywhere.
- Preload exposes only the typed `window.todoList.*` facade; the raw `ipcRenderer` is never reachable from page code.
- CSP set in both `index.html` and `capture.html`.
- API key is persisted under the OS userData dir and never re-sent to the renderer in cleartext — `publicView()` returns only a redacted version.
- JSON-RPC bridge is disabled by default and guarded with access protection.

### Accessibility

- WCAG 2.2 AA contrast for all foreground/background pairs in `packages/desktop/app/renderer/styles/global.css`.
- `prefers-reduced-motion` honored in global CSS.
- Every tappable element has press + commit states.
- Live regions: statusbar (`aria-live="polite"`), AI pane (`role="log"`).

### License

MIT — see [LICENSE](./LICENSE).

See the [open-source software inventory](./OPEN_SOURCE.md) for third-party dependencies.

### See also

- [AGENTS.md](./AGENTS.md) — concise implementation invariants for AI coding agents.
- [docs/task-creation-and-storage.md](./docs/task-creation-and-storage.md) — task creation, AI intent, and storage contracts.
- [DEVELOPING.md](./DEVELOPING.md) — local dev loop, code layout, conventions.
- [docs/architecture.md](./docs/architecture.md) — deeper architecture notes.

---

## 中文

> 一个 AI 原生的桌面待办应用，构建于 Pi coding-agent SDK 之上——agent 运行时就是真正的 `@earendil-works/pi-coding-agent`，直接跑在 Electron 主进程内，没有 shim、没有外部容器、没有 stdio 桥。
> 快速捕获、自由组织、写 Markdown 笔记、在 Excalidraw 上手绘、直接向助手提问——全部在同一个 Electron 应用内完成。

![status](https://img.shields.io/badge/status-RC_1.0.0--rc7-yellow)
![electron](https://img.shields.io/badge/electron-33-47848F)
![pi](https://img.shields.io/badge/Pi_SDK-0.85.1-blue)

### 特性亮点

- **快速捕获**——全局快捷键 `Ctrl+Shift+T` 弹出常驻顶层的小输入框。丢一句进去，`Ctrl+Enter` 提交，回到你刚才在做的事。
- **每个待办自带 Markdown**——每个 TODO 携带完整 Markdown 正文，最多保留 20 个历史版本，一键回滚。每个任务有独立的磁盘目录，附件、手绘、笔记同处一处。
- **Excalidraw 手绘**——任意待办可挂手绘；缩略图出现在编辑器中，点击进入专属画板。字体本地打包。
- **子任务与今日待办**——把 TODO 拆成内联子任务；今日待办视图分「计划内 / 已逾期」两段，并提供 AI 行动建议。
- **命令面板**——在面板里多选任务，批量改优先级、标签、日期、删除，无需动鼠标。
- **链接自动抓取元信息**——粘贴 URL 时自动抓取页面标题与 meta 描述。
- **AI 原生**——构建**在** Pi coding-agent SDK **之上**，而非外挂。`todo_*`、`content_*`、`drawing_*` 是 agent 一等工具；助手像队友一样读、起草、更新你的内容。三级权限（自动 / 通知+撤销 / 拦截）决定它能在不询问的前提下做到哪一步。工具调用的输入输出可在 JSON 与纯文本间切换。
- **任务健康检查**——只读的健康扫描会标出陈旧、孤立或前后不一致的任务并给出修复建议；未经你同意不做任何修改。
- **隐私安全诊断包**——可导出一份屏蔽了敏感信息的诊断包，便于上报问题。
- **零遥测**——API key、数据、磁盘都在你本地。JSON-RPC 桥（Unix socket / Windows 命名管道）**默认关闭**并带访问保护，是唯一的对外接口。

### 快速开始

```bash
pnpm install          # .npmrc 已开启 shamefully-hoist + auto-install-peers
node resources/build-tray-icon.mjs
pnpm dev
```

应用启动时会在平台 userData 目录下使用一个空的数据目录。把 DeepSeek API Key 填进**设置 → DeepSeek API Key**，选模型，开聊。

> ### ⚠️ 2.0 不兼容 1.x
>
> 2.0 删除了 SQLite 与全部迁移代码。**没有从 1.x 升级的数据通道** —— 1.x 的
> `db.sqlite` 不会被读取，也不会被删除（启动时会在日志里警告一次）。
> 已经在 1.1.0 / 1.1.1 上的机器（数据已经是文件）原地可用；更早的 1.0.x 需要
> 先在 1.x 里导出 Markdown 内容。详见 [docs/releases/2.0.0.md](docs/releases/2.0.0.md)。

### 构建与发布

```bash
pnpm build            # 通过 electron-vite 产出 out/
pnpm typecheck        # 对三个 project 跑 tsc --noEmit
pnpm test             # vitest run（单测 + 桥 + skills）
pnpm e2e              # playwright（需先 pnpm build）

pnpm dist             # electron-builder，本机目标
pnpm dist:win         # NSIS 安装包 + portable
pnpm dist:mac         # DMG（x64 + arm64）
pnpm dist:linux       # AppImage + .deb
```

仅 dev 启动成功并不足以证明打包后的应用可用：pnpm 会自动安装打包器遗漏的 peer 依赖。运行时所需的所有 peer 依赖必须声明在应用的生产依赖中并写入 `pnpm-lock.yaml`。

### 架构

```
┌─────────────────────── 渲染进程 (React 18 + TS) ───────────────────────┐
│   侧边栏  │  待办列表  │  编辑器 (Markdown + 手绘)  │  AI 面板        │
│                       ▲ window.todoList.* (contextBridge)             │
└───────────────────────┼────────────────────────────────────────────────┘
                        │ 受校验的 IPC router (packages/desktop/app/main/ipc/router.ts)
┌─────────────────────── 主进程 ─────────────────────────────────────────┐
│  ipc/router ─ todo/content/drawing/inbox/settings/ai 处理器          │
│       │                                                               │
│       ├── files/TodoRepo ─┐                                           │
│       ├── files/MD  ─────┴── Markdown 文件 + 任务目录                 │
│       ├── files/Drawings (JSON 场景 + 缩略图)                          │
│       │                                                               │
│       └── ai/runtime ── AIRuntime 契约 + 策略 + 历史投影              │
│              │                                                       │
│              └── ai/sdk-runtime ── Pi coding-agent SDK 会话           │
│                     ├── ai/sdk-domain-tools (todo_*、content_* 等)    │
│                     ├── ai/sdk-tools (Pi 原生文件 / 搜索 / shell)     │
│                     └── ai/endpoints (deepseek/openai/anthropic/ollama/custom)
└───────────────────────────────────────────────────────────────────────┘
                        ▲
                        │ JsonRpcBridge (Unix socket / 命名管道，默认关闭)
                        │
        ┌───────────────┴───────────────┐
        │   外部脚本 / 插件             │
        │   $ echo '{"jsonrpc":"2.0",    │
        │   "id":1,"method":"todo.list", │
        │   "params":{}}' | nc -U …sock  │
        └────────────────────────────────┘
```

### AI 运行时集成模型

agent 运行时就是真正的 `@earendil-works/pi-coding-agent`（`0.85.1`，
配套 `pi-ai` 与 `pi-agent-core`），通过 `npm` 引入并直接跑在 Electron
主进程内——没有 shim、没有外部 harness 容器、没有 stdio 桥。依赖声明在
`package.json`，版本钉在 `pnpm-lock.yaml`。

#### 契约层与实现层

- `packages/desktop/app/main/ai/runtime.ts` 拥有契约：`AIRuntime` 接口、
  `AIRuntimeDeps`、`getAIRuntime()` / `peekAIRuntime()` /
  `warmupAIRuntime()` / `resetAIRuntimeForRetry()` 生命周期、
  `foldHistory()`，以及策略辅助函数（`handlePreExecute()`、
  `decideMutatingToolGate()`、`grantSessionTool()` /
  `revokeSessionTool()`）。
- `packages/desktop/app/main/ai/sdk-runtime.ts` 是实现：`createSdkRuntime(deps)`
  通过 `createSdkSession()`（`packages/desktop/app/main/ai/sdk-session.ts`）为每条对话
  建立一个 `AgentSession`，其 `cwd` 是 AI 工作区、`agentDir` 是
  `<workspace>/.agent`；应用系统提示词来自
  `resources/ai/system-prompt.md`。
- 工具来自四处：Pi 原生文件 / 搜索 / shell 工具
  （`packages/desktop/app/main/ai/sdk-tools.ts`）、应用自有的领域工具
  （`packages/desktop/app/main/ai/domain-tools.ts`，经 `sdk-domain-tools.ts` 装配）、
  实时绘图 MCP 工具（`sdk-drawing-tools.ts`）与后台任务工具
  （`sdk-background-tools.ts`）。
- `packages/desktop/app/main/ai/endpoints.ts` 解析服务商（`deepseek` / `openai` /
  `anthropic` / `ollama` / 自定义），`packages/desktop/app/main/ai/pi-model.ts`
  把它接成 Pi 模型。

对话记录由 `packages/desktop/app/main/ai/sdk-session-storage.ts` 管理：一条对话一个目录，
位于 `<workspace>/conversations/<base64url(id)>/`，其中
`sessions/*.jsonl` 是记录、`conversation.json` 是列表元数据。

渲染端对这一拆分无感——`window.todoList.ai.*` 的契约保持不变。

#### 三级权限

权限分级由宿主拥有，集中在 `packages/desktop/app/shared/permission-tiers.ts`。
`registerDomainTools` 注册的每个工具都会先过 `tierFor(toolName)`：

| 层级         | 示例工具                         | UI                                  |
| ------------ | -------------------------------- | ----------------------------------- |
| auto         | `todo_list`, `content_readBody`  | 静默执行                            |
| notify-undo  | `todo_update`, `content_writeBody` | 8 秒撤销 toast                     |
| block        | `todo_delete`, `content_restoreVersion` | 显式确认弹窗                    |

工具实现见 `packages/desktop/app/main/ai/domain-tools.ts` 的 `registerDomainTools`；
外部脚本侧的安全闸见 `docs/adr/006-json-rpc-bridge-capability-token.md`。

### 安全

- 全程 `contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`。
- preload 仅暴露类型化的 `window.todoList.*` 门面；页面代码无法触达原始 `ipcRenderer`。
- `index.html` 与 `capture.html` 均设置 CSP。
- API key 持久化在 OS userData 目录，绝不明文回传渲染进程——`publicView()` 只返回脱敏版本。
- JSON-RPC 桥默认关闭并带访问保护。

### 可访问性

- `packages/desktop/app/renderer/styles/global.css` 中所有前景/背景配色满足 WCAG 2.2 AA 对比度。
- 全局 CSS 遵循 `prefers-reduced-motion`。
- 每个可点元素均有 press + commit 状态。
- 活动区域：状态栏（`aria-live="polite"`）、AI 面板（`role="log"`）。

### 许可证

MIT——见 [LICENSE](./LICENSE)。

第三方依赖见[开源软件清单](./OPEN_SOURCE.md)。

### 文档插件

发布版的 Excalidraw 和思维导图分别提供离线插件包。在「设置 → 插件管理」查看安装状态，选择对应版本的 ZIP 或解压文件夹即可安装。安装后，两款插件分别存放在应用配置目录下的 `document-plugins/drawing` 和 `document-plugins/mindmap`。卸载会保留已有文档及版本记录。

### 另请参阅

- [AGENTS.md](./AGENTS.md)——给 AI 编码 agent 的简要实现不变式。
- [docs/task-creation-and-storage.md](./docs/task-creation-and-storage.md)——任务创建、AI 意图与存储契约。
- [DEVELOPING.md](./DEVELOPING.md)——本地开发流程、代码布局与约定。
- [docs/architecture.md](./docs/architecture.md)——更深入的架构说明。
