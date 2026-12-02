# Plugin Platform Design

状态：提案（Draft）。本文档同时记录**当前实现基线**和**目标抽象**；未标注为
“现状”的内容不要求一次性重构完成。

## 1. 背景与问题

当前仓库已经有一个可工作的统一包管理器和 Cordis 运行时插件体系，但“插件声明”、
“运行时贡献”和“AI 执行面”仍由多个不同形状的对象描述：

| 现有层 | 职责 | 问题 |
| --- | --- | --- |
| `PluginPackageManager` | 发现、安装、校验、移除包，按包定位文件和读取能力声明 | 只管理包状态，不拥有 runtime contribution |
| `PluginManifestRuntime` | Cordis plugin 生命周期、依赖排序、诊断 | 只面向进程内已构造好的 `Plugin`，不知道安装包、能力和权限 |
| `plugin.packages` 服务 | 向 runtime plugin 暴露 `available()`、`subscribe()`、`packageFile()` | 故意很窄，不应继续堆叠 Catalog、权限和 UI 职责 |
| Cordis availability gate | 安装状态变化时创建或释放 child fiber | 每类插件仍各自实现 gate，缺少统一的 activation coordinator |
| Renderer contribution manifest | 声明导航、面板、编辑器、工具展示 | 与安装包元数据、AI 能力声明分别演进 |
| `AICapabilityPack` | 注册 AI tools、prompts、skills、contexts、presentations、MCP servers | 已是完整 runtime contribution，但不同插件自行注册，通用 MCP/CLI 由桥接层手工同步 |
| `todoPackage.plugin.capabilities.aiCapabilities` | 声明 MCP / CLI | 仍是包字段而非用户可审阅的 `plugin.json`；Skills 尚未进入同一个声明 |

主要症状：

1. **声明没有一个最终 schema**：`package.json#todoPackage.plugin`、生成的
   `plugin-packages/<id>/manifest.json` 和 runtime `AICapabilityPack` 表达的是同一插件
   的不同投影。
2. **生命周期分成两段**：`PluginPackageManager` 只管理 installed 状态，Cordis
   availability gate 再决定是否注册贡献；这两段还没有统一状态机。
3. **Skill 与执行面的注册路径不同**：Drawing 和 Office 已通过
   `AICapabilityPack.skills` 注册文件型 Skill；通用 MCP/CLI bridge 暂时只生成 tools 和
   MCP servers，不生成 Skill。
4. **权限模型分散**：AI tool 有 `permissionTier`，MCP capability 有 tier，OAuth
   有专用实现，CLI 又有独立 runner。缺少统一的插件权限清单。
5. **认证声明没有完全归一**：MCP 使用扁平 `oauth2` 字段；CLI 目前依赖外部 CLI 自身
   的登录状态，还没有可校验的 `auth` descriptor。

目标不是发明第二个插件系统，而是把上面这些机制收敛成一条主路径：**一个 Plugin Package，一套生命周期，多个 Extension Points**。

### 当前实现核对

| 能力 | 当前状态 | 权威代码 |
| --- | --- | --- |
| 包发现、安装、校验、移除 | 已实现 | `packages/plugin-management/src/plugin-package-manager.ts` |
| 包资源定位 | 已实现 | `packages/desktop/app/main/cordis/plugin-package-service.ts` |
| capability-only 包 | 已实现；`entry: null` 且无 renderer payload | `packages/plugin-github/package.json` |
| 文件型 Skill | 已实现；插件根目录 `skills/<name>/SKILL.md` 会被自动打包 | `scripts/plugin-package-files.mjs`、`packages/desktop/app/main/ai/skill-catalog.ts` |
| 插件注册 Skill | 已实现；通过 `AICapabilityPack.skills` + `filePath` | `packages/plugin-editor-drawing/src/main/ai-capabilities.ts`、`packages/plugin-editor-office/src/ai-capabilities.ts` |
| MCP OAuth 2.0 | 已实现公开 client + PKCE + loopback callback | `packages/desktop/app/main/plugin-capabilities/oauth.ts` |
| CLI 固定 argv 桥 | 已实现；不经过 shell | `packages/desktop/app/main/plugin-capabilities/provider.ts` |
| 统一 `plugin.json` / 权限清单 / CLI auth checker | 未实现，属于本文目标 | - |

## 2. 参考模型

### Claude Mod

借鉴它的“激活上下文”思想：一个 Mod 不只是提示词，而是指令、工具集、权限策略、UI 入口和可观察状态的一次组合。这里只借鉴模型组织方式；本系统不与 Claude Mode 集成。

映射到本系统：

- Plugin 负责贡献能力。
- Mod / Activation Profile 决定当前会话启用哪些贡献。
- 用户和宿主保留最终控制权；插件不能强制切换模式或静默扩权。

### DSH Plugin

DSH 的官方开源实现是 [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)，采用 MIT 协议；仓库定位就是 “Everything is a Plugin”。`@deepseek-ai/cordis` 包也指向该仓库内的 `vendor/cordis`。

可参考的实现与文档：

- [Cordis first plugin](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cordis-tutorial/01-first-plugin.md)
- [Plugin market](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/plugin-market.md)

借鉴声明式扩展点与服务注册的分离：

- Plugin manifest 声明“我能贡献什么”。
- Host extension point 决定“如何加载和验证”。
- 服务注册只用于跨插件共享的真实服务，普通贡献不强行变成全局服务。

#### 决策：Cordis 是底座，不是插件协议

**以 DSH Cordis 作为运行时底座，但不把 Cordis 的插件加载机制直接当作应用层 Plugin Package 机制。**

Cordis 负责通用运行时问题：

1. plugin 生命周期：`apply` / `dispose`、child fiber、原子卸载。
2. service registry 与依赖注入：required / optional service、provider 检查。
3. plugin manifest 的依赖排序、失败隔离、重试和诊断。
4. availability gate：安装状态变化时先释放旧 fiber，再创建新 fiber。
5. 同一个 root context 内的一致运行时语义。

应用层 Plugin Platform 继续自有负责：

1. 插件包发现、下载、校验、安装、卸载和资源 hash。
2. `plugin.json` schema、版本兼容性和 extension point descriptor。
3. renderer / main / capability 进程边界与 lazy loading。
4. permission ids、OAuth 凭据、MCP endpoint、CLI argv 白名单。
5. Plugin Manager UI 和用户可见状态。
6. `todos/`、`ai-workspace/` 等数据目录边界保护。

因此，不建议把 `cordis.yml` 或 DSH Plugin Market 的安装形态直接引入为最终用户插件分发协议。分层应该是：

```text
Plugin Package (app-owned plugin.json)
  -> Plugin Catalog / Package Store
  -> typed extension point adapters
  -> Cordis Plugin / child fiber
  -> typed host services
```

Cordis 是内核 substrate，不是插件协议本身。这样可以继续复用 DSH 的生命周期与服务注册模型，同时保住本应用对权限、进程边界、任务数据和 AI 能力审批的控制。

### IntelliJ Platform Plugin

借鉴 IntelliJ 的成熟边界：

- 插件有稳定 id、版本、兼容范围和依赖声明。
- manifest 是扩展点清单，而不是一段无结构的配置。
- 插件加载失败不应拖垮宿主。
- 插件与宿主之间通过公开 API 交互，不允许反向依赖应用私有实现。

## 3. 设计原则

1. **一个插件只有一个稳定 id**：`pluginId` 不随功能页、capability 或 renderer entry 改变。
2. **包、实例、贡献分离**：包是静态发布物；实例是激活后的 Cordis fiber；贡献是挂在 host extension point 上的能力。
3. **Manifest first**：能力、权限、激活条件、兼容性先声明；代码入口只提供必要的实现。
4. **声明式优先**：MCP、CLI、UI 元数据尽量不写代码；只有确实需要状态或协议逻辑的插件提供 main/renderer entry。
5. **Host owns extension points**：插件不能注册任意系统行为，只能向宿主公开的 extension point 贡献。
6. **零 UI 是合法形态**：AI、MCP、CLI、background service 插件不应被迫提供 renderer payload。
7. **Skill 与执行分离**：Skill 负责告诉模型“何时做、怎么做”；MCP、CLI、native tool 负责“实际执行”。Skill 本身不提供凭据，也不扩大执行权限。
8. **默认最小权限**：未声明的能力不可用；未授权的 network、CLI、credential 访问必须被 host 拦截。
9. **任务数据边界不变**：插件可以贡献工具和 UI，但用户任务数据仍然只住在 `todos/`，AI 会话仍然只住在 `ai-workspace/conversations/`。

## 4. 目标模型

### 4.1 Plugin Package

**现状**：插件身份从各 workspace 的
`package.json#todoPackage.plugin` 读取。打包脚本把它投影为
`out/plugin-packages/<id>/manifest.json`，安装后的权威状态由
`PluginPackageManager` 和 inventory 管理。该 split 能让现有 monorepo 安全演进，
但 `package.json` 仍然同时承载 npm 和插件两种身份。

**目标**：第三方插件使用独立的 `plugin.json`；`package.json` 只保留构建元数据。
本节的 JSON 是目标 schema，不是当前已落盘的格式。迁移期由构建器从
`todoPackage.plugin` 生成等价 descriptor，并为现有包保留读取兼容。

```json
{
  "id": "github",
  "apiVersion": "2026.12",
  "version": "1.0.0",
  "displayName": "GitHub",
  "description": "GitHub MCP and gh CLI integration",
  "icon": "GH",
  "publisher": "ai-sea",
  "kind": "capability",
  "activation": {
    "startup": false,
    "onDemand": true
  },
  "permissions": [
    "plugin.capability.skill",
    "plugin.capability.mcp",
    "plugin.capability.cli",
    "plugin.credential.oauth",
    "plugin.credential.external-command"
  ],
  "entries": {},
  "contributes": {
    "ai": {
      "skills": [
        {
          "id": "github-workflow",
          "path": "skills/github/SKILL.md",
          "invocation": ["user", "model"]
        }
      ],
      "mcpServers": [
        {
          "id": "remote",
          "name": "GitHub MCP",
          "version": "1.0.0",
          "url": "https://api.githubcopilot.com/mcp/",
          "auth": {
            "type": "oauth2",
            "authorizationUrl": "https://github.com/login/oauth/authorize",
            "tokenUrl": "https://github.com/login/oauth/access_token",
            "clientId": "PUBLIC_CLIENT_ID",
            "scopes": ["repo", "read:user"],
            "pkce": "S256",
            "redirect": "host-loopback"
          }
        }
      ],
      "cli": [
        {
          "id": "gh_cli",
          "name": "GitHub CLI",
          "executable": {
            "command": "gh",
            "resolution": "host-path"
          },
          "auth": {
            "type": "external-command",
            "check": {
              "command": ["gh", "auth", "status"],
              "acceptExitCodes": [0]
            },
            "login": {
              "mode": "user-terminal",
              "command": ["gh", "auth", "login"],
              "interactive": true
            }
          },
          "tools": [
            {
              "id": "repo_list",
              "command": ["gh", "repo", "list"],
              "permissionTier": "auto"
            }
          ]
        }
      ]
    }
  }
}
```

插件的发布目录约定如下。Skill 是普通包资源，但只有在插件激活后才会进入 AI
Skill catalog：

```text
plugin-root/
  plugin.json              # target; current source is todoPackage.plugin
  main/                    # optional
  renderer/                # optional
  skills/
    github/
      SKILL.md
      references/
  resources/
```

`skills/<skill-id>/SKILL.md` 是当前已经实施的规范路径：

- `scripts/plugin-package-files.mjs` 自动收集插件根目录的 `skills/`，不需要在
  `todoPackage.plugin.resources` 里重复声明。
- `packages/plugin-editor-drawing/skills/drawing-mcp/`
  和 `packages/plugin-editor-office/skills/office_ppt_master/` 是现有样例。
- 插件激活后通过 `AICapabilityPack.skills` 注册 `filePath`；Skill catalog 以文件名
  去重，并保留 `source: "plugin:<id>"` 供 UI 和诊断使用。

目标 manifest 中的 `contributes.ai.skills[].path` 必须指向包内文件。第三方插件
不应引入第二套 Skill 根目录约定。

`kind` 是展示与安装策略的提示，不是 extension point 的限制：

- `capability`：只有 main/AI Skill/MCP/CLI 能力，没有 renderer entry。
- `editor`：贡献文档编辑器。
- `ui`：贡献导航、面板、设置页等。
- `service`：贡献主进程服务或后台任务。
- `app`：以上组合。

### 4.2 Plugin Instance

生命周期必须分成**包状态**和**运行时状态**两层。当前实现已经具备这个分层，但
安装层和 Cordis activation 还没有统一为一个 `PluginInstance` API。

#### 当前包状态

```mermaid
stateDiagram-v2
    [*] --> Discovered: inventory 中发现包
    Discovered --> Uninstalled: 用户移除 / 默认安装被 .removed 抑制
    Discovered --> Installing: install(id, source)
    Uninstalled --> Installing: 用户重新安装
    Installing --> Rejected: 路径、ZIP、大小或 SHA-256 校验失败
    Installing --> Installed: 校验通过并原子 rename
    Installed --> Removing: remove(id)
    Removing --> Uninstalled: 写 .removed，释放目录并通知
    Rejected --> Uninstalled
    Installed --> [*]: 进程退出
    Uninstalled --> [*]: 进程退出
```

这一层只回答“包文件是否存在且可信”。`status()` 仍能为 uninstalled 包展示
metadata，所以 UI 不必先安装才能显示插件卡片。

#### 当前运行时状态

```mermaid
stateDiagram-v2
    [*] --> Waiting: 包未安装
    Waiting --> Activating: available(id) 变为 true
    Activating --> Active: Cordis child fiber apply 成功
    Activating --> Failed: required service / manifest / registration 失败
    Active --> Deactivating: available(id) 变为 false
    Failed --> Deactivating: 安装状态变化或重试
    Deactivating --> Waiting: effect / MCP / Skill / tool 全部释放
    Active --> Active: capability snapshot 刷新
```

`createAvailabilityGatePlugin` 负责 gate，Drawing、MindMap、Office 和通用
MCP/CLI bridge 都在安装状态变化后重建贡献。当前通用 MCP/CLI bridge 仍通过
`createPluginCapabilityRuntime().pack()` 手工同步到 `ai.tools`；目标是把这段同步
也收进统一的 Cordis activation transaction。

#### 目标事务

一个已安装插件被启用或更新时，host 创建一个 `PluginInstance`，由
`PluginManifestRuntime` 管理其 Cordis child fiber：

```mermaid
stateDiagram-v2
    [*] --> Discovered
    Discovered --> Rejected: manifest / hash / API version invalid
    Discovered --> Installed: install + verify
    Installed --> Resolving: availability gate opens
    Resolving --> Activating: deps + permissions ready
    Resolving --> Degraded: optional service missing
    Resolving --> Failed: required service missing / apply failed
    Activating --> Active: contributions committed
    Activating --> RollingBack: any contribution fails
    RollingBack --> Failed: candidate snapshot disposed
    Active --> Reloading: update / retry
    Degraded --> Reloading: update / retry
    Reloading --> Resolving: candidate fiber starts; old snapshot remains active
    Resolving --> Failed: candidate rejected; keep old snapshot
    Active --> Deactivating: disable / uninstall / host shutdown
    Degraded --> Deactivating: disable / uninstall
    Failed --> Deactivating: retry / remove
    Deactivating --> Uninstalled: all contributions disposed
    Installed --> Uninstalled: remove without activation
    Uninstalled --> Installed: install again
    Rejected --> [*]
    Uninstalled --> [*]
```

状态含义：

| 状态 | 是否可贡献 | 含义 |
| --- | --- | --- |
| `Discovered` | 否 | 已发现包，尚未完成 schema、hash、兼容性校验 |
| `Installed` | 否 | 包已落盘并通过完整性校验，等待 activation |
| `Resolving` | 否 | 正在解析依赖、权限、认证前置条件和 extension point |
| `Activating` | 否 | 正在候选 Cordis child fiber 中创建 contribution snapshot |
| `Active` | 是 | 所有必需贡献已原子提交 |
| `Degraded` | 是 | 可选依赖缺失，但至少一组贡献仍可用 |
| `Failed` | 否 | 激活失败；旧 snapshot 已保留或回滚 |
| `Reloading` | 否 | 准备新版本、校验兼容性并创建候选实例；旧 snapshot 暂时继续服务 |
| `Deactivating` | 否 | 正在释放 tools、prompts、skills、MCP、CLI、UI 和 service |
| `Uninstalled` | 否 | 包文件已移除或从未安装；`.removed` 可阻止默认源自动重装 |

宿主保证：

- active 插件拥有独立 Cordis child fiber。
- reload 先准备候选 fiber，再原子切换 snapshot 并 dispose 旧 fiber。
- 一个插件失败不会让其他插件消失。
- diagnostics 可以按 `pluginId` 看到状态、缺失服务、错误和贡献列表。
- Skill、tool、MCP、CLI、renderer 和 service 的注册共享同一个 activation
  transaction；任何一步失败都会回滚 candidate snapshot。

一次激活/重载必须按以下顺序完成：

1. 读取并校验 manifest、API version、package digest 和权限。
2. 检查 required service、凭据前置条件和贡献 id 冲突。
3. 通过各 extension point adapter 生成候选 contribution set。
4. 在候选 Cordis child fiber 中应用插件，暂不对外发布贡献。
5. 原子替换 `ActiveContributionSnapshot`。
6. 释放旧 snapshot 和旧 child fiber。

插件卸载或重载时，host 必须先撤销模型可见工具和 MCP/CLI 能力，再释放
Skill、renderer payload 和 service，避免会话在切换过程中看到半套能力。

### 4.3 Extension Point

Extension point 是宿主拥有的类型化契约。插件只贡献 descriptor + optional implementation。

| Extension point | 贡献形态 | 是否需要代码 | 初始宿主 |
| --- | --- | --- | --- |
| `document.editor` | 文件类型、editor payload、版本面板 | 需要 renderer entry | DocumentsView / DocumentEditorRegistry |
| `document.import` | import format / converter | 可选 main/renderer | document importers |
| `renderer.ui` | navigation、pane、settings、tool presentation | 需要 renderer entry | renderer contribution composer |
| `ai.tool` | 原生 AI tool descriptor / executor | 需要 main entry | AI contribution host |
| `ai.prompt` | system prompt fragment only | 声明或代码 | AI contribution host |
| `ai.skill` | `SKILL.md` + references/scripts/assets | 声明式包资源 | AI Skill catalog |
| `ai.mcp` | remote MCP endpoint + auth | 声明优先 | MCP client bridge |
| `ai.cli` | 固定命令桥 + argv 参数 | 声明 | CLI runner |
| `main.service` | Cordis service provider | 需要 main entry | kernel context |
| `main.background` | startup / scheduled / disposable task | 需要 main entry | background runtime |

贡献 id 在包内唯一，宿主组成全局 id 时使用：

```text
<pluginId>.<capabilityId>.<itemId>
```

模型可见工具名仍使用现有 snake_case 风格，但必须能从诊断反向解析到 plugin 和 capability。

### 4.4 Skill、MCP 与 CLI 的关系

Skill 不是工具，不是传输层，也不是认证机制。它是一份可版本化、可引用的工作流
说明，用来告诉模型“什么时候做、先做什么、失败后怎么恢复”：

```markdown
---
name: github-workflow
description: 查询仓库、Issue 和 PR 时使用；修改远端状态前必须确认目标对象。
---

# GitHub workflow

- 列表和只读查询优先使用 `plugin_github_repo_list` 或 GitHub MCP。
- 写入操作必须根据当前用户请求生成最小参数，并等待宿主逐次确认。
- 不把 token、`gh auth login` 或原始 shell 字符串传给模型工具。
```

#### 当前已有的 Skill

Skill 不是文档里的未来概念，仓库已经有三条落地路径：

| Skill | 位置 | 注册方式 |
| --- | --- | --- |
| `drawing-mcp` | `packages/plugin-editor-drawing/skills/drawing-mcp/` | Drawing Cordis plugin 把 `SKILL.md` 的绝对路径放进 `AICapabilityPack.skills` |
| `office_ppt_master` | `packages/plugin-editor-office/skills/office_ppt_master/` | Office Cordis plugin 启动后注册文件型 Skill |
| `plugin-development` | `resources/ai/skill-packages/plugin-development/` | 应用级 bundled Skill，不依赖某个插件安装状态 |

打包器已经自动收集插件根目录的 `skills/`。`skill-catalog.ts` 负责：

1. 从应用级目录加载文件型 Skill。
2. 把插件贡献的 `filePath` 适配为 Pi SDK 的可读取 Skill。
3. 按名称去重；应用级 Skill 优先，其次才是插件贡献。
4. 在 UI 列表中保留 `source: "plugin:<id>"`，并能随插件卸载移除。

当前 `plugin-github` 只包含 MCP 和 CLI，还没有签入自己的 `SKILL.md`。本节的
`github-workflow` 是下一阶段应补齐的插件级样例，不是 npm 包声明的替代品。

#### Skill 不能代替 `ai.cli`

`SKILL.md` 是模型可读的说明，不是可执行工具。没有 `ai.cli` 时，模型可以知道
“应该运行 `gh repo list`”，却没有经过宿主授权、参数校验、超时控制和凭据隔离的
执行入口。`ai.cli` 的意义是提供一个**受控、类型化、可审计的 argv bridge**：

- 把固定命令前缀声明为数据，例如 `["gh", "repo", "list"]`。
- 让模型只提供经过 schema 校验的追加 `args`，不经过 shell。
- 由宿主统一应用 `permissionTier`、超时、取消、输出截断和脱敏。
- 把 CLI 自身管理的登录态（例如 `gh auth login`）保留在系统凭据存储中。

因此三者职责不同：

| 层 | 回答的问题 | 能否访问外部系统 |
| --- | --- | --- |
| `ai.skill` | 何时使用、按什么顺序、哪些操作需要确认 | 否 |
| `ai.mcp` | 如何通过 MCP 协议访问远端或本地服务 | 是，受 host 授权 |
| `ai.cli` | 如何以固定 argv 调用已安装的 CLI | 是，受 host 授权 |

`ai.skill` 的职责是：

- 告诉模型何时使用某组工具、工具之间的顺序、失败时如何恢复。
- 可以引用 `references/`、`scripts/`、`assets/`，但这些脚本不会自动获得执行权限。
- 由 host 在插件激活时加入 catalog，在插件卸载时原子移除。
- 可以被用户显式调用（`/skill:github`），也可以由模型按 description 发现。

`ai.mcp` 和 `ai.cli` 的职责：

- 把真实可执行能力以 `AIToolContribution` 暴露给 AI host。
- 声明认证、超时、权限 tier、固定命令前缀和参数 schema。
- 由 host 执行，不由 Skill 直接执行。

因此，GitHub 插件通常同时包含：

```text
ai.mcp:   GitHub MCP 连接（可选执行面）
ai.cli:   gh 命令桥（可选执行面）
ai.skill: github 工作流（如何选择和使用上述执行面）
```

Skill 可以不存在；没有 Skill 的 MCP/CLI 工具仍可被模型直接调用。反过来，只有
Skill 也不会产生任何外部访问能力。

### 4.5 Capability Descriptor

MCP 和 CLI 不应该作为孤立的 `aiCapabilities` 存在，而是统一 extension point 的 descriptor：

```ts
interface PluginExtensionPointDescriptor<TDescriptor, TImplementation = unknown> {
  readonly point: string;
  readonly descriptor: TDescriptor;
  readonly implementation?: TImplementation;
}

interface PluginContribution {
  readonly id: string;
  readonly point: string;
  readonly permissions: readonly PluginPermissionId[];
  readonly descriptor: unknown;
}
```

Host 为每个 point 提供独立 adapter：

- `McpCapabilityAdapter`：生成现有 `AIMcpServerContribution`。
- `CliCapabilityAdapter`：生成现有 `AIToolContribution`。
- `SkillCapabilityAdapter`：校验 `SKILL.md`，生成 `AISkillContribution`。
- `PromptCapabilityAdapter`：只注册 prompt fragment，不混入 Skill。
- `RendererCapabilityAdapter`：生成 renderer manifest。
- `DocumentEditorAdapter`：注册 file type 和 editor backend。
- `ServiceCapabilityAdapter`：注册 Cordis service。

Adapter 只做三件事：校验 descriptor、检查权限、把能力桥接到已有 host service。它不认识“GitHub”或“Office”。

## 5. 生命周期与宿主服务

### 5.1 Plugin Catalog Service

**现状**：`PluginPackageManager` 已经承担包发现、安装、校验、移除和资源定位；
`plugin.packages` Cordis service 只暴露 runtime plugin 需要的窄接口：

```ts
interface PluginPackageResourceService {
  available(id: string): boolean;
  subscribe(listener: () => void): () => void;
  packageFile(id: string, relativePath: string): string | null | undefined;
}
```

**目标**：在包管理器之上增加只读的 `PluginCatalogService`，统一给 renderer、
diagnostics 和 activation coordinator 返回“包状态 + runtime 状态 + 贡献摘要”。
它不取代包管理器，也不拥有凭据：

```ts
interface PluginCatalogService {
  list(): readonly PluginPackageSummary[];
  get(id: string): PluginPackageSummary | null;
  enabled(id: string): boolean;
  subscribe(listener: () => void): () => void;
}
```

它返回统一摘要：

```ts
interface PluginPackageSummary {
  readonly id: string;
  readonly version: string;
  readonly displayName: string;
  readonly description: string;
  readonly icon: string;
  readonly installed: boolean;
  readonly enabled: boolean;
  readonly state: PluginActivationState;
  readonly capabilities: readonly PluginCapabilitySummary[];
}
```

`PluginPackageManager` 继续只负责安装、校验、原子替换和资源解析；
`PluginCatalogService` 是跨层查询入口；真正的 runtime contribution 仍由 Cordis
plugin 注册。

### 5.2 Activation

激活来源分为三类：

1. **startup**：声明 `activation.startup=true` 的插件随 optional plugin phase 启动。
2. **on demand**：AI tool、renderer pane、document kind 首次被访问时激活。
3. **event**：宿主允许的事件触发；插件不能自行订阅任意系统事件。

对现有 optional editors，继续使用 `createAvailabilityGatePlugin`；当前输入已经是
`PluginPackageManager.available(pluginId)`。目标实现改为订阅统一的
`PluginCatalogService`，以便 gate 能同时检查安装状态、兼容性和用户启用状态。

当前 activation 已有两条路径：

1. Drawing、MindMap、Office：runtime package 自己创建 Cordis plugin，并由
   availability gate 管理完整 child fiber。
2. 通用 MCP/CLI：`createPluginCapabilityRuntime()` 生成 `AICapabilityPack`，再由
   composition root 手工注册到 `ai.tools`。

第二条路径是下一阶段最需要收敛的地方。最终应由一个通用 capability runtime
plugin 读取 package descriptor，并在同一个 Cordis effect 中注册 MCP、CLI、Skill、
prompt 和 presentation；composition root 不再维护额外同步状态。

### 5.3 Plugin Context

插件 entry 收到的 context 只暴露公开服务：

```ts
interface PluginContext {
  readonly pluginId: string;
  readonly logger: PluginLogger;
  readonly config: PluginConfigReader;
  readonly credentials: PluginCredentialReader;
  readonly registerContribution(
    contribution: PluginContribution,
  ): ContributionDisposer;
  readonly requireService<T>(id: string): T;
  readonly optionalService<T>(id: string): T | undefined;
}
```

插件不得：

- 直接读取 `config.json`。
- 直接访问 `todos/`、`ai-workspace/conversations/`。
- 直接写入 Cordis registry。
- 通过内部 import 依赖 `packages/desktop/app/main` 或 application tree。

## 6. 安全、权限与凭据

### 6.1 Permission ids

权限声明应进入 plugin manifest，而不是分散在各 adapter 中：

```text
plugin.capability.skill
plugin.capability.mcp
plugin.capability.cli
plugin.credential.oauth
plugin.credential.external-command
plugin.credential.host
plugin.network.https
plugin.renderer.ui
plugin.document.fileType
plugin.service.provide
```

精细资源继续追加 scope：

```text
plugin.mcp:github.remote
plugin.cli:github.gh_cli
plugin.oauth:github.remote
plugin.renderer.pane:github.status
```

### 6.2 默认策略

| 能力 | 默认权限 |
| --- | --- |
| Skill 加载 | 只读；进入 catalog 前校验 manifest 和包内路径 |
| 只读 CLI status | manifest 可声明 `auto`，但必须经过 host 审阅 |
| 写入型 CLI | `block`，每次用户确认 |
| MCP tool call | `block`，除非 host 明确标记只读 |
| OAuth authorize/logout | 用户显式操作 |
| renderer pane | 安装启用后可见；执行敏感动作仍需要权限检查 |
| main service | 必须声明 `plugin.service.provide` |

CLI capability 只允许声明固定 argv 前缀和参数数组，不支持 shell 字符串。MCP 远端 endpoint 默认要求 HTTPS；loopback HTTP 只用于本地开发或本地服务。

### 6.3 MCP 认证声明

**现状**：MCP 连接地址和认证已经分开，但当前包格式使用扁平的 `oauth2` 字段：

```json
{
  "kind": "mcp",
  "id": "remote",
  "url": "https://api.githubcopilot.com/mcp/",
  "oauth2": {
    "authorizationUrl": "https://github.com/login/oauth/authorize",
    "tokenUrl": "https://github.com/login/oauth/access_token",
    "clientId": "PUBLIC_CLIENT_ID",
    "scopes": ["repo", "read:user"]
  }
}
```

当前运行时的实际行为：

- 未声明 `oauth2`：不附加 token；适合匿名 endpoint。
- 声明 `oauth2`：host 执行 OAuth 2.0 Authorization Code + PKCE，回调固定为
  `127.0.0.1` loopback，token 保存到 `userData/config.json#pluginCredentials`。
- 当前还没有声明 bearer token 的正式格式；不要在包里伪造一个不受 host 管理的
  `Authorization` header。

**目标**：把认证归一为一个独立 `auth` object，由 host credential provider 处理，
插件代码不读取 token：

```json
{
  "id": "remote",
  "url": "https://api.githubcopilot.com/mcp/",
  "auth": {
    "type": "oauth2",
    "authorizationUrl": "https://github.com/login/oauth/authorize",
    "tokenUrl": "https://github.com/login/oauth/access_token",
    "clientId": "PUBLIC_CLIENT_ID",
    "scopes": ["repo", "read:user"],
    "pkce": "S256",
    "redirect": "host-loopback"
  }
}
```

目标支持以下 MCP auth 类型；标为“待实现”的不能当作当前能力使用：

| `auth.type` | manifest 字段 | 行为 |
| --- | --- | --- |
| `none` | 无 | 只适用于明确允许匿名访问的 endpoint；当前可用 |
| `oauth2` | URLs、public `clientId`、scopes、PKCE | host 打开浏览器、监听 loopback callback、保存并刷新 token；当前以扁平 `oauth2` 字段实现 |
| `bearer` | `credentialRef` | 待实现：host 提示用户输入凭据，并在请求头注入，不把值交给插件代码 |

目标 bearer 声明如下。`credentialRef` 是宿主凭据 key，不是 token 本身：

```json
{
  "auth": {
    "type": "bearer",
    "credentialRef": "plugin:github:remote",
    "inject": {
      "header": "Authorization",
      "scheme": "Bearer"
    }
  }
}
```

约束：

- `oauth2` 必须使用 PKCE `S256`；桌面应用不接受 manifest 内的
  `clientSecret`。当前 parser 仍可读取该字段，这是需要移除的兼容行为；需要
  confidential client 时应通过 host 的后端 broker 处理。
- authorization / token / resource metadata URL 默认必须为 HTTPS；只允许
  `localhost` / `127.0.0.1` 的 HTTP 开发环境。
- `redirect` 固定为 host 管理的 loopback callback，不允许插件自带 callback
  server。
- token key 使用 `pluginId + contributionId`，不写入插件包、MCP URL、日志或
  renderer state。
- 认证失败返回 `needs-auth` / `expired`，不能把错误正文中的 token 回显给 UI。

### 6.4 CLI 认证声明

**现状**：CLI capability 还没有 `auth` 字段。GitHub 示例依赖用户预先在终端执行
`gh auth login`，随后由 `gh` 自己读取系统凭据；`gh auth status` 当前只是一个
权限 tier 为 `auto` 的普通工具，不是宿主执行的凭据检查器。这个模型能工作，但
Plugin Manager 无法区分“未登录”和“命令失败”。

CLI 有两种合法认证路径，二者都不允许 AI 直接执行登录交互：

#### 外部 CLI 自己管理凭据

这是 `gh auth login` 的推荐方式。manifest 只声明如何检查用户是否已登录，以及
用户主动点击“登录”时宿主如何打开终端：

```json
{
  "auth": {
    "type": "external-command",
    "check": {
      "command": ["gh", "auth", "status"],
      "acceptExitCodes": [0]
    },
    "login": {
      "mode": "user-terminal",
      "command": ["gh", "auth", "login"],
      "interactive": true
    }
  }
}
```

- `check` 是可被 host 周期性调用的只读诊断命令。
- `login` 只由用户在 Plugin Manager 中触发，在可见终端中运行；不生成 AI tool。
- 登录完成后 host 重新执行 `check`，不读取 `~/.config/gh` 或系统 keychain 内部格式。
- 如果宿主无法启动可见终端，则展示等价的用户指令，而不是让模型代为执行。

#### 宿主托管凭据

需要用户提供 PAT/API key 时，manifest 只引用 credential id，并声明允许注入的位置：

```json
{
  "auth": {
    "type": "host-credential",
    "credentialRef": "github.cli-token",
    "inject": {
      "env": {
        "GH_TOKEN": "$credential"
      }
    }
  }
}
```

- Secret 只存在 host 的 credential store（V1 由 `config.json` 的
  `pluginCredentials` 承载）；插件代码和 renderer 只能看到 `needs-auth` /
  `authorized` / `expired`。
- Runner 为子进程构造最小环境变量，只注入 manifest 白名单中的 binding。
- CLI 命令参数中禁止出现 `$credential` 展开；凭据只能通过 host 注入的 env、
  stdin 或协议头传递。
- stdout/stderr 和诊断信息在持久化前必须经过常见 secret 模式脱敏。

两种 CLI auth descriptor 都只描述**状态检查和凭据注入策略**，不把登录命令暴露
为模型工具。`external-command` 不存储 token；`host-credential` 的 secret 只存在
host credential store。对 GitHub 来说：

- 希望复用用户已有的 `gh` 登录：选择 `external-command`。
- 希望宿主统一管理 PAT：选择 `host-credential`，并显式声明只允许注入
  `GH_TOKEN`。
- 两者不能同时生效；一个 CLI capability 只能声明一个主 `auth` 策略。

### 6.5 OAuth 与凭据边界

OAuth 是 host-owned credential provider，不是插件代码库：

- 插件只声明 authorization/token URL、client id、scopes。
- 授权流程、PKCE、state、callback server、token storage、refresh、logout 都由 host 完成。
- token 只保存在 `userData/config.json`，`publicView()` 必须继续剔除。
- 插件 entry 读取到的 credential reader 只返回“已授权/未授权/过期”，不允许读取 token 明文。

CLI 的外部登录凭据不由 AI待办存储；宿主托管的 PAT/API key 与 OAuth token
使用独立 credential ref，不能因为同一个插件而互相复用。

## 7. UI 与 Plugin Manager

设置页不应再叫“文档插件”，而是统一的 Plugin Manager：

```text
Plugins
  GitHub        capability      active     Skill, MCP, CLI
  Obsidian      editor          active     document.editor
  Office        editor          active     document.editor
  Automation    service + ui    active     main.service, renderer.ui
  Pet           service + ui    active     main.service, renderer.ui
```

每个插件详情页展示：

- 版本、发布者、兼容 host API。
- capability / extension point 列表。
- 权限、凭据和授权状态，以及对应的登录/退出操作。
- activation state、最近错误、restart/disable。

Renderer 的加载路径保持 lazy：

1. renderer 先读 composed contribution manifest。
2. 只为当前可见/需要的 payload 生成加载请求。
3. `PluginRendererHost` 按 pluginId + payloadId 动态 import，并管理 styles/cache。
4. capability-only 插件没有 renderer payload，也不进入 payload 加载列表。

## 8. Mod 组合层

Mod 是本系统内插件贡献之上的组合层，不是新的插件类型，也不是外部 Claude Mode 集成点：

```ts
interface ModDefinition {
  readonly id: string;
  readonly label: string;
  readonly promptFragments: readonly string[];
  readonly skillIds: readonly string[];
  readonly toolIds: readonly string[];
  readonly mcpCapabilityIds: readonly string[];
  readonly permissionPreset: 'auto' | 'ask' | 'restricted';
}
```

插件可以贡献候选 Mod，但：

- 用户选择后才生效。
- Mod 不能加入当前插件未声明的工具。
- Mod 不能覆盖 destructive tool 的 `block` 语义。
- AI 只看到当前 Mod 暴露的工具子集，不看到所有插件能力。

这解决了“插件一多，AI 工具列表失控”的问题。

## 9. 目标目录与模块边界

```text
packages/kernel
  plugin manifest runtime
  availability gate
  typed service registry

packages/contracts
  plugin package manifest schema
  extension point descriptors
  permission ids
  public IPC DTOs

packages/plugin-management
  package discovery/install/verify
  package catalog and resource locator

packages/desktop/app/main/cordis
  package resource service
  activation coordinator

packages/desktop/app/main/plugin-capabilities
  MCP/CLI descriptor parser
  host-owned OAuth provider
  tool/MCP adapters

packages/*
  individual plugins
```

依赖方向：

```text
contracts
  <- kernel
  <- plugin-management
  <- individual renderer/main plugins

kernel + plugin-management + individual plugins
  <- desktop composition root
```

`plugin-management` 不应依赖 Electron、`packages/desktop` 或任何具体插件。
Credential provider 和 Cordis adapters 仍住在 `packages/desktop/app/main`，因为
它们依赖 application 的安全边界；只有稳定、纯数据接口才下沉到 contracts。

插件允许依赖：

- `@ai-todo/contracts`
- `@ai-todo/kernel` 公开 plugin 类型
- host 暴露的公开 plugin SDK

插件禁止依赖：

- `@ai-todo/desktop`
- application tree 内部模块
- Electron / Node built-ins（renderer 插件）
- 其他插件的内部导出

## 10. 迁移路径

### Phase 1：引入统一 manifest，不改行为

- **待完成**：新增 `plugin.json` schema 和校验器。
- 当前以 `todoPackage.plugin` 作为构建期来源；生成的 `manifest.json` 已带 digest。
- 目标 manifest 统一声明 `contributes.ai.skills/mcpServers/cli/permissions`。
- 增加测试：schema 校验、贡献 id 唯一性和包内路径逃逸防护。

### Phase 2：支持 capability-only plugin

- **已完成**：打包器允许 `entry: null`、`files: []` 的能力包。
- **已完成**：GitHub 已移除空的 renderer payload。
- **已完成**：capability-only 包不会进入 renderer payload 加载列表。
- **待完成**：统一 Plugin Manager UI 显示 MCP/CLI/Skill/授权状态。

### Phase 3：合并包管理器

- **已完成**：`PluginPackageManager` 管理所有插件包，旧
  `DocumentPluginStore` 已删除。
- **已完成**：assets、metadata digest、package digest 和 `packageFile()` 都走同一
  套包管理路径。
- **已完成**：IPC 使用 `app.pluginPackages`，并保留 `plugin.capabilities` 查询。
- **待完成**：增加统一 `PluginCatalogService`，把 installed 与 runtime state 投影
  给 UI 和 diagnostics。

### Phase 4：统一能力桥

- **部分完成**：Drawing 和 Office 已在自己的 Cordis fiber 内注册
  `AICapabilityPack`，Skill 文件路径已进入 catalog。
- **部分完成**：MCP/CLI provider 已读取 `PluginPackageManager` 的包能力，并生成
  `AIMcpServerContribution` / `AIToolContribution`。
- **待完成**：把通用 MCP/CLI provider 改成一个 Cordis runtime plugin，去掉
  composition root 中手工 `syncPluginCapabilities()` 的重复生命周期。
- **待完成**：归一 MCP `auth` descriptor，增加 bearer auth，并移除 manifest
  `clientSecret`。
- **待完成**：增加 CLI `auth` descriptor、`gh auth status` checker、
  user-terminal login 和 host credential env injection。
- **待完成**：让统一 adapter 同时生成 tool、MCP、Skill、prompt、presentation 的
  candidate contribution set，并支持原子回滚。

### Phase 5：迁移存量插件

| 现有包 | 当前状态 | 下一步 |
| --- | --- | --- |
| plugin-editor-drawing | editor + renderer UI + `drawing-mcp` Skill + MCP/tools | 继续验证 Skill 与工具名映射 |
| plugin-editor-mindmap | editor + renderer UI + tools | 增加文件型 Skill |
| plugin-editor-office | editor + renderer payload + `office_ppt_master` Skill + MCP | 保持 PPT Master 资源同步 |
| plugin-automation | main service + renderer pane + tools | 评估是否需要独立 Skill |
| plugin-pet | main service + renderer UI | 无 AI 能力 |
| plugin-github | capability-only：MCP + CLI，无本地 Skill | 增加 `github-workflow/SKILL.md` 与 auth checker |

### Phase 6：Mod / Profile

- 引入 mod registry。
- AI runtime 根据 mod 过滤 tool / MCP contributions。
- Plugin Manager 能显示某个 mod 启用了哪些插件贡献。

## 11. 验收标准

1. `plugin-github` 不再需要 renderer entry。
2. 所有已安装插件在同一个 Plugin Manager 中可见。
3. 卸载插件后，它的 AI Skills、tools、MCP servers、CLI tools、renderer UI 和
   document editors 全部消失。
4. OAuth、MCP、CLI 权限和认证状态都能从 plugin manifest 反向追踪到具体
   contribution id。
5. 一个插件激活失败不影响其他插件。
6. 不新增数据库或 schema 表；安装包资产仍以文件 + digest 管理。
7. renderer 包仍然 lazy load，capability-only 插件不会增加 host bundle。
8. 现有 document editor 插件可以在兼容 alias 下继续工作。
9. 插件包无法通过 Skill 路径逃逸、任意 env 注入或 shell 字符串绕过宿主权限。

## 12. 开放问题

1. 第三方插件是否要求发布签名，还是先接受离线 ZIP + digest？
2. 插件私有配置是否并入 `config.json`，还是拆成 `userData/plugin-config.json`？
3. Mod 是否进入首版，还是等统一 capability registry 稳定后再做？
4. MCP 支持范围是否只保留 Streamable HTTP，还是补 stdio / SSE？
