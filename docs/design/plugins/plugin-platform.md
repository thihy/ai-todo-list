# Plugin Platform Design

状态：提案（Draft）。本文档描述目标抽象，不要求一次性重构现有插件。

## 1. 背景与问题

当前仓库已经有多层“插件”概念，但它们没有收敛到一个通用 Plugin 模型：

| 现有层 | 职责 | 问题 |
| --- | --- | --- |
| `PluginManifestRuntime` | Cordis plugin 生命周期、依赖排序、诊断 | 只面向进程内已构造好的 `Plugin`，不知道安装包、能力和权限 |
| `DocumentPluginStore` | 发现、安装、校验 document plugin 资产 | 被当作唯一的可安装插件管理器；名字和能力都偏向“文档编辑器” |
| Renderer contribution manifest | 声明导航、面板、编辑器、工具展示 | 与安装包元数据、AI 能力声明分别演进 |
| `AICapabilityPack` | 注册 AI tools、prompts、skills、MCP servers | 生命周期由调用方手工同步，不是统一的 plugin extension point |
| `capabilities.aiCapabilities` | 声明 MCP / CLI | 挂在 `documentPlugin.capabilities` 下面；GitHub 这类无 UI 插件被迫提供空 renderer entry |

主要症状：

1. **概念耦合**：`documentPlugin` 同时承担包管理、renderer loading、文档编辑器能力和 AI 能力宿主。
2. **能力包没有一等身份**：GitHub 插件没有编辑器 UI，却必须声明 `rendererEntry` 并产出一个空 payload。
3. **多套 manifest**：package 字段、renderer manifest export、AI capability pack、document capabilities 各自描述插件的一部分。
4. **生命周期重复**：Office AI pack、MCP/CLI provider、optional editor plugin 都各自订阅安装状态并重建能力。
5. **Skill 没有一等身份**：现行的 `AICapabilityPack.skills` 只是代码内数组；插件包里的 `SKILL.md`、引用资源和用户可调用入口没有统一的 manifest 描述。
6. **权限模型分散**：AI tool 有 `permissionTier`，MCP capability 有 tier，OAuth 有专用实现，CLI 又有独立 runner。缺少统一的插件权限清单。

目标不是发明第二个插件系统，而是把上面这些机制收敛成一条主路径：**一个 Plugin Package，一套生命周期，多个 Extension Points**。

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

安装包的最小身份由独立的 plugin manifest 描述。`package.json` 可以保留构建元数据，但不应再是运行时契约。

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
  plugin.json
  main/                    # optional
  renderer/                # optional
  skills/
    github/
      SKILL.md
      references/
  resources/
```

`skills/<skill-id>/SKILL.md` 是规范路径；`contributes.ai.skills[].path` 必须指向
包内文件。迁移期可继续读取现有的 `resources/skills/`，但新插件不应继续新增
第二套路径约定。

`kind` 是展示与安装策略的提示，不是 extension point 的限制：

- `capability`：只有 main/AI Skill/MCP/CLI 能力，没有 renderer entry。
- `editor`：贡献文档编辑器。
- `ui`：贡献导航、面板、设置页等。
- `service`：贡献主进程服务或后台任务。
- `app`：以上组合。

### 4.2 Plugin Instance

一个已安装插件被启用后，host 创建一个 `PluginInstance`，内部继续交给现有 `PluginManifestRuntime` 管：

```mermaid
stateDiagram-v2
    [*] --> Discovered
    Discovered --> Rejected: manifest / hash / API version invalid
    Discovered --> Installed: install + verify
    Installed --> Disabled: first install
    Disabled --> Resolving: enable / availability gate opens
    Resolving --> Activating: deps + permissions ready
    Resolving --> Degraded: optional service missing
    Resolving --> Failed: required service missing / apply failed
    Activating --> Active: contributions committed
    Active --> Reloading: update / reload
    Degraded --> Reloading: update / retry
    Failed --> Reloading: retry
    Reloading --> Resolving: create candidate; old snapshot remains active
    Activating --> Active: commit candidate + dispose old snapshot
    Active --> Deactivating: disable / uninstall / host shutdown
    Degraded --> Deactivating
    Failed --> Deactivating
    Deactivating --> Disabled: disable complete
    Deactivating --> Removed: uninstall complete
    Disabled --> Removed: uninstall
    Rejected --> [*]
    Removed --> [*]
```

状态含义：

| 状态 | 是否可贡献 | 含义 |
| --- | --- | --- |
| `Discovered` | 否 | 已发现包，尚未完成 schema、hash、兼容性校验 |
| `Installed` | 否 | 包已落盘并通过完整性校验，但未启用 |
| `Disabled` | 否 | 用户关闭插件；资源保留，不创建 runtime fiber |
| `Resolving` | 否 | 正在解析依赖、权限、认证前置条件和 extension point |
| `Activating` | 否 | 正在候选 Cordis child fiber 中创建 contribution snapshot |
| `Active` | 是 | 所有必需贡献已原子提交 |
| `Degraded` | 是 | 可选依赖缺失，但至少一组贡献仍可用 |
| `Failed` | 否 | 激活失败；旧 snapshot 已保留或回滚 |
| `Reloading` | 否 | 准备新版本、校验兼容性并创建候选实例；旧 snapshot 暂时继续服务 |
| `Deactivating` | 否 | 正在释放 tools、prompts、skills、MCP、CLI、UI 和 service |

宿主保证：

- active 插件拥有独立 Cordis child fiber。
- availability 变化先准备候选 fiber，再原子切换 snapshot 并 dispose 旧 fiber。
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

插件禁用、卸载或重载时，host 必须先撤销模型可见工具和 MCP/CLI 能力，再释放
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

Skill 不是工具，也不是认证机制。它是一份可版本化、可引用的工作流说明：

```markdown
---
name: github
description: 查询仓库、Issue 和 PR 时使用。修改远端状态前先确认目标对象。
---

# GitHub workflow

- 列表和只读查询优先使用 `plugin_github_repo_list` 或 GitHub MCP。
- 写入操作必须根据当前用户请求生成最小参数，并等待宿主确认。
- 不把 token、`gh auth login` 或原始 shell 字符串传给模型工具。
```

`ai.skill` 的职责：

- 告诉模型何时使用某组工具、工具之间的顺序、失败时如何恢复。
- 可以引用 `references/`、`scripts/`、`assets/`，但这些脚本不会自动获得执行权限。
- 由 host 在插件激活时加入 catalog，在插件禁用时原子移除。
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

替代“DocumentPluginStore 是插件管理器”的假设：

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

`PluginPackageStore` 只负责安装、校验、原子替换和资源解析；`PluginCatalogService` 才是 runtime 查询入口。

### 5.2 Activation

激活来源分为三类：

1. **startup**：声明 `activation.startup=true` 的插件随 optional plugin phase 启动。
2. **on demand**：AI tool、renderer pane、document kind 首次被访问时激活。
3. **event**：宿主允许的事件触发；插件不能自行订阅任意系统事件。

对现有 optional editors，继续使用 `createAvailabilityGatePlugin`，但 gate 的输入改成 `PluginCatalogService.enabled(pluginId)`，而不是 `DocumentPluginStore.available(id)`。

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

MCP 的连接地址和认证必须是两个独立字段。认证由 host credential provider
处理，插件代码不读取 token：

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

V1 应支持以下 MCP auth 类型：

| `auth.type` | manifest 字段 | 行为 |
| --- | --- | --- |
| `none` | 无 | 只适用于明确允许匿名访问的 endpoint |
| `oauth2` | URLs、public `clientId`、scopes、PKCE | host 打开浏览器、监听 loopback callback、保存并刷新 token |
| `bearer` | `credentialRef` | host 提示用户输入凭据，并在请求头注入，不把值交给插件代码 |

约束：

- `oauth2` 必须使用 PKCE `S256`；桌面应用不接受 manifest 内的
  `clientSecret`，需要 confidential client 时应通过 host 的后端 broker 处理。
- authorization / token / resource metadata URL 默认必须为 HTTPS；只允许
  `localhost` / `127.0.0.1` 的 HTTP 开发环境。
- `redirect` 固定为 host 管理的 loopback callback，不允许插件自带 callback
  server。
- token key 使用 `pluginId + contributionId`，不写入插件包、MCP URL、日志或
  renderer state。
- 认证失败返回 `needs-auth` / `expired`，不能把错误正文中的 token 回显给 UI。

### 6.4 CLI 认证声明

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
  contribution registry

packages/contracts
  plugin package manifest schema
  extension point descriptors
  permission ids
  public IPC DTOs

packages/plugin-host
  package discovery/install/verify
  catalog service
  extension point registry
  main host adapter
  credential provider
  Skill/MCP/CLI/document/renderer adapters

packages/*
  individual plugins
```

依赖方向：

```text
contracts <- kernel <- plugin-host <- desktop composition root
    ^          ^
    |          |
  individual renderer/main plugins
```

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

- 新增 `plugin.json` schema 和校验器。
- 保留 `todoPackage.documentPlugin` 作为兼容 alias。
- `documentPlugin.capabilities.aiCapabilities` 继续可读，但标记 deprecated。
- 增加 `contributes.ai.skills` 路径校验和 `SKILL.md` frontmatter 校验。
- 增加测试：manifest 解析、schema 校验、贡献 id 唯一性和包内路径逃逸防护。

### Phase 2：支持 capability-only plugin

- 打包器允许没有 renderer entry 的插件。
- GitHub 移除空的 `document-plugin-github` payload。
- renderer runtime 不再为无 renderer contribution 的插件生成 payload 加载请求。
- plugin manager UI 显示 capability-only 插件。

### Phase 3：合并包管理器

- 新建 `PluginPackageStore`，`DocumentPluginStore` 改成薄兼容层。
- IPC 从 `app.documentPlugins` 过渡到 `plugin.list/install/remove/enable/disable`。
- 所有插件状态、资产 hash、metadata digest 都走同一个 store。

### Phase 4：统一能力桥

- MCP/CLI provider 从“读取 document capabilities”改为“读取 plugin catalog + extension point registry”。
- 增加 `SkillCapabilityAdapter`，把插件 `skills/` 目录映射到现有 AI Skill catalog。
- MCP OAuth、CLI external-command auth、host credential binding 统一走 host
  credential service。
- 从插件 manifest schema 移除 `clientSecret`；confidential client 只能通过
  host-owned broker 或用户配置接入。
- AI capability pack、renderer contribution、document editor registration 都由 host adapter 创建。
- 删除手工的 Office AI pack 同步逻辑，改为 plugin activation lifecycle。

### Phase 5：迁移存量插件

| 现有包 | 目标形态 |
| --- | --- |
| plugin-editor-drawing | editor + renderer UI + AI Skill + MCP/tool |
| plugin-editor-mindmap | editor + renderer UI + AI Skill + MCP/tool |
| plugin-editor-office | editor + renderer payload + AI Skill + MCP/tool |
| plugin-automation | main service + renderer pane + AI Skills/tools |
| plugin-pet | main service + renderer UI |
| plugin-github | capability-only：AI Skill + MCP + CLI |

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
