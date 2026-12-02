# Plugin Platform Design

状态：Cordis-first 方向已确定，本文档是插件机制的权威设计。实现以 Cordis
现有能力为基线，不再建设平行插件运行时。

## 0. 结论先行

这套机制只保留五个概念，避免“Plugin”一词同时表示安装包、运行实例、AI 能力集
和扩展点：

| 概念 | 角色 | 是否由本应用重新实现 |
| --- | --- | --- |
| Plugin package | 可安装、校验、升级和卸载的分发物 | 是，属于桌面宿主边界 |
| Cordis `Plugin` | 唯一运行时插件入口 | 否，直接使用 DSH Cordis |
| Cordis `Fiber` | 唯一插件运行实例 | 否，由 `ctx.plugin()` 创建、`fiber.dispose()` 释放 |
| Skill | 告诉模型何时、按什么顺序使用能力 | 是，复用现有 Pi Skill catalog |
| MCP / CLI capability | 经由宿主授权后执行外部操作 | 是，复用现有 AI contribution registry |

因此：

- 进程内插件直接实现 Cordis `Plugin`，不定义 `AIPlugin`、`PluginInstance`、
  `PluginContext`、activation coordinator 或候选贡献快照。
- 安装包状态和 Cordis 运行时状态是两个事实来源：前者回答“文件和信任状态是什么”，
  后者回答“Cordis fiber 是否已 apply”。它们不是重复的插件实例。
- MCP/CLI bridge 本身也是普通 Cordis plugin：在 `apply(ctx)` 中注册贡献，在
  dispose 时撤销。
- Skill 是工作流说明，MCP/CLI 是执行面。`ai.cli` 不是 Skill 的同义词，也不是
  让模型执行任意 shell 的入口。
- OAuth、bearer token、CLI 登录态和特殊 MCP 签名都归宿主凭据边界管理。普通插件
  只能声明认证方式，不能读取 secret。
- 本应用借鉴 Claude Mod 的“激活上下文”思想，但不与 Claude Mode 集成，也不把
  Claude Mode 作为运行时依赖。

明确不做：

1. 不在 Cordis 上再设计一套插件生命周期。
2. 不要求插件为了“统一抽象”再实现一层 manifest runtime。
3. 不提供通用 extension-point descriptor、adapter 基类或 contribution
   transaction。
4. 不允许插件通过自定义认证代码直接接触宿主 token。
5. 不把安装包目录、renderer payload 或 capability-only 包当成另一种运行时插件。

## 1. 背景与问题

当前仓库已经有一个可工作的统一包管理器和 Cordis 运行时插件体系。问题不在于抽象
不够多，而在于此前试图为 Cordis 已有能力再建一层 `PluginInstance`、activation
transaction 和通用 extension-point framework，这会制造第二套插件系统：

| 现有层 | 职责 | 问题 |
| --- | --- | --- |
| `PluginPackageManager` | 发现、安装、校验、移除包，按包定位文件和读取能力声明 | 只管理包状态，不拥有 runtime contribution |
| `PluginManifestRuntime` | Cordis plugin 生命周期、依赖排序、诊断 | 只面向进程内已构造好的 `Plugin`，不知道安装包、能力和权限 |
| `plugin.packages` 服务 | 向 runtime plugin 暴露 `available()`、`subscribe()`、`packageFile()` | 故意很窄，不应继续堆叠 Catalog、权限和 UI 职责 |
| Cordis availability gate | 安装状态变化时创建或释放 child fiber | 已经承担运行时启停；不应再包一层 coordinator |
| Renderer contribution manifest | 声明导航、面板、编辑器、工具展示 | 与安装包元数据、AI 能力声明分别演进 |
| `AICapabilityPack` | 注册 AI tools、prompts、skills、contexts、presentations、MCP servers | 已是完整 runtime contribution，但不同插件自行注册，通用 MCP/CLI 由桥接层手工同步 |
| `todoPackage.plugin.capabilities.aiCapabilities` | 声明 MCP / CLI | 仍是包字段而非用户可审阅的 `plugin.json`；Skills 尚未进入同一个声明 |

主要症状：

1. **声明没有一个最终 schema**：`package.json#todoPackage.plugin`、生成的
   `plugin-packages/<id>/manifest.json` 和 runtime `AICapabilityPack` 表达的是同一插件
   的不同投影。
2. **包状态与运行时状态本来就不同**：`PluginPackageManager` 管安装，Cordis
   fiber 管运行。强行统一成 `PluginInstance` 状态机会重复 Cordis 的生命周期。
3. **Skill 与执行面的注册路径不同**：Drawing 和 Office 已通过
   `AICapabilityPack.skills` 注册文件型 Skill；通用 MCP/CLI bridge 暂时只生成 tools 和
   MCP servers，不生成 Skill。
4. **权限模型分散**：AI tool 有 `permissionTier`，MCP capability 有 tier，OAuth
   有专用实现，CLI 又有独立 runner。缺少统一的插件权限清单。
5. **认证声明没有完全归一**：MCP 使用扁平 `oauth2` 字段；CLI 目前依赖外部 CLI 自身
   的登录状态，还没有可校验的 `auth` descriptor。

目标不是发明第二个插件系统，而是把职责收敛为：**Cordis Plugin 是唯一运行时插件；
应用只管理可安装包、宿主策略和已有 contribution registry。**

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

#### 决策：直接使用 Cordis 作为插件运行时

**不再设计自己的 `Plugin`、`PluginInstance` 或 activation coordinator。进程内插件
直接实现 Cordis `Plugin`，由 `ctx.plugin()` 创建 fiber，由 `fiber.dispose()` 卸载。**

Cordis 负责通用运行时问题：

1. plugin 生命周期：`apply` / `dispose`、child fiber、原子卸载。
2. service registry 与依赖注入：required / optional service、provider 检查。
3. plugin manifest 的依赖排序、失败隔离、重试和诊断。
4. availability gate：安装状态变化时先释放旧 fiber，再创建新 fiber。
5. 同一个 root context 内的一致运行时语义。

应用层只负责 Cordis 不应承担的边界：

1. 插件包发现、下载、校验、安装、卸载和资源 hash。
2. 安装包 schema、版本兼容性、签名或 digest。
3. renderer payload 的 lazy loading 与进程边界。
4. permission ids、OAuth 凭据、MCP endpoint、CLI argv 白名单。
5. Plugin Manager UI 和用户可见状态。
6. `todos/`、`ai-workspace/` 等数据目录边界保护。

`cordis.yml` 和 DSH Plugin Market 不直接作为本应用的分发协议，因为桌面应用还需要
审核安装包、隔离 renderer payload、管理凭据和展示用户授权。但这只是**分发边界**，
不是第二套运行时插件抽象。分层应该是：

```text
Plugin Package (manifest + inventory + digest)
  -> PluginPackageManager (install / trust)
  -> Cordis Plugin apply(ctx)
  -> Cordis service injection + existing host registries
  -> Fiber dispose on unload
```

Cordis 是运行时插件 API，不是只读“底座”。只有安装、信任、UI 和凭据策略继续由应用
实现；不要在 Cordis 之上再发明生命周期或扩展点注册机制。

插件作者看到的最小契约就是一个 Cordis plugin：

```ts
import type { Context, Plugin } from '@ai-todo/kernel';

export const plugin: Plugin<unknown> = {
  name: 'github-capabilities',
  inject: ['ai.tools'],
  apply(ctx: Context) {
    const tools = ctx.get('ai.tools');
    if (!tools) throw new Error('ai.tools is unavailable');

    return ctx.effect(
      () => tools.registerPack(createGitHubCapabilityPack()),
      'github AI capabilities',
    );
  },
};
```

这里没有第二个 `Plugin` 接口。安装包提供的是这个 Cordis plugin 的入口；能力注册
通过现有宿主 service 完成，卸载由 Cordis effect 和 fiber dispose 完成。

### IntelliJ Platform Plugin

借鉴 IntelliJ 的成熟边界：

- 插件有稳定 id、版本、兼容范围和依赖声明。
- manifest 是扩展点清单，而不是一段无结构的配置。
- 插件加载失败不应拖垮宿主。
- 插件与宿主之间通过公开 API 交互，不允许反向依赖应用私有实现。

## 3. 设计原则

1. **一个插件只有一个稳定 id**：`pluginId` 不随功能页、capability 或 renderer entry 改变。
2. **包与 Cordis fiber 分离**：包是静态发布物；运行时实例就是 Cordis fiber，不新增 `PluginInstance`。
3. **Manifest first**：能力、权限、激活条件、兼容性先声明；代码入口只提供必要的实现。
4. **声明式优先**：MCP、CLI、UI 元数据尽量不写代码；只有确实需要状态或协议逻辑的插件提供 main/renderer entry。
5. **复用现有 host registries**：插件通过 Cordis 注入使用现有公开服务，不新增通用 descriptor/adapter 框架。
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

`kind` 是展示与安装策略的提示，不是运行时插件类型的限制：

- `capability`：只有 main/AI Skill/MCP/CLI 能力，没有 renderer entry。
- `editor`：贡献文档编辑器。
- `ui`：贡献导航、面板、设置页等。
- `service`：贡献主进程服务或后台任务。
- `app`：以上组合。

### 4.2 Cordis Fiber

包状态与运行时状态保持两层，这不是待消除的重复抽象：

- `PluginPackageManager` 回答“文件是否已安装、完整且可信”。
- Cordis 回答“插件是否已 apply、注入了哪些服务、何时 dispose”。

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

#### Cordis 运行时状态

```mermaid
stateDiagram-v2
    [*] --> Waiting: 包未安装
    Waiting --> Activating: available(id) 变为 true
    Activating --> Active: ctx.plugin() / fiber apply 成功
    Activating --> Failed: required service / manifest / registration 失败
    Active --> Disposing: available(id) 变为 false / uninstall / shutdown
    Failed --> Disposing: 安装状态变化或 retry
    Disposing --> Waiting: fiber.dispose() 完成
    Active --> Active: Cordis effect 内重新注册贡献
```

完整流程如下。`PluginManifestRuntime` 只负责把已校验的 Cordis plugin 交给
`ctx.plugin()` 并投影 startup/diagnostics；它不是新的 plugin 类型，也不是第二套
生命周期：

```mermaid
sequenceDiagram
    participant User
    participant Packages as PluginPackageManager
    participant Gate as availability gate
    participant Cordis
    participant Plugin as Cordis Plugin

    User->>Packages: install / enable
    Packages->>Packages: verify manifest, path, digest
    Packages-->>Gate: availability changed
    Gate->>Cordis: ctx.plugin(plugin)
    Cordis->>Plugin: apply(ctx)
    Plugin->>Cordis: ctx.effect(register contributions)
    Cordis-->>Gate: Fiber active
    User->>Packages: disable / uninstall
    Packages-->>Gate: availability changed
    Gate->>Cordis: fiber.dispose()
    Cordis->>Plugin: run disposers in reverse order
    Cordis-->>Gate: Fiber disposed
```

`createAvailabilityGatePlugin` 继续负责安装状态 gate。`PluginManifestRuntime`
可以保留为很薄的启动编排和诊断投影，用于 manifest 校验、required/optional
service 检查、retry 和 diagnostics；它不是第二套 plugin loader。任何新增功能都先
问“能否用 `ctx.plugin()`、`ctx.inject()`、`ctx.effect()` 或 `ctx.provide()`
表达”；不能回答时再扩展宿主服务，而不是扩展一套插件抽象。

明确不实现：

- 不增加 `PluginInstance`；Cordis `Fiber` 就是实例。
- 不增加 `ActiveContributionSnapshot` 或候选/旧两套 snapshot。
- 不增加统一 activation transaction。贡献应在同一个 Cordis effect 中注册，并通过
  `ctx.effect()` / dispose 回调按注册逆序释放。
- reload 默认先 dispose 旧 fiber，再 apply 新 fiber；失败时暴露 degraded/failed，
  不为了“热切换”再造一套事务系统。

通用 MCP/CLI bridge 当前仍由 composition root 手工同步到 AI registry。正确的收敛
方式是把它做成一个普通 Cordis plugin，在 `apply()` 中注册能力、在 dispose 时撤销；
不是增加新的 coordinator。

### 4.3 扩展面复用现有 Registry

不定义通用 `PluginExtensionPointDescriptor`、`PluginContribution` 或一组 adapter。
插件直接使用 Cordis 注入到的宿主公开服务；这些服务背后已有自己的类型、校验和
生命周期。

| 贡献 | 直接使用的宿主 API | 是否需要代码 |
| --- | --- | --- |
| document.editor | 现有 `DocumentEditorRegistry` / document services | 需要 main + renderer |
| renderer.ui | 现有 renderer contribution manifest | 需要 renderer entry |
| ai.* | 现有 `AICapabilityPack` / AI contribution registry | main entry 或 capability bridge |
| main.service | Cordis service provider | 需要 main entry |
| main.background | Cordis effect / background service | 需要 main entry |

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

### 4.5 Capability Declaration

插件包在 `package.json#todoPackage.plugin.capabilities.aiCapabilities`
（能力包也可以直接使用 `todoPackage.plugin.capabilities`）中声明两类执行能力：

- `mcpServers`：一个 Streamable HTTP MCP endpoint，可声明 OAuth 2.0 授权。
- `cli`：一组固定 argv 命令桥，例如 GitHub CLI。

MCP 和 CLI 的 manifest 是**包声明**，不是运行时 contribution。安装包解析器只负责
schema、路径、权限和 digest 校验；真正的运行时注册由普通的 Cordis plugin 完成：

```text
manifest.aiCapabilities
  -> host parser / permission check
  -> capability bridge plugin apply(ctx)
  -> existing AIMcpServerContribution / AIToolContribution APIs
  -> fiber dispose removes registrations
```

不定义通用 `PluginExtensionPointDescriptor`、`PluginContribution`，也不再为每种能力
规划 adapter 基类。每个 bridge 只需要把一种声明翻译成一个现有贡献对象；它不懂
“GitHub”或“Office”。

当前通用 bridge 仍由 composition root 手工同步，这是待迁移实现；收敛方向是把它
改成 Cordis plugin，而不是再增加 manager 或 coordinator。

责任边界：

| 层 | 负责 | 不负责 |
| --- | --- | --- |
| Plugin package | 发布文件、manifest、digest、权限声明 | Cordis fiber 生命周期 |
| Cordis plugin | apply、service 注入、effect 注册与 dispose | 包安装与凭据存储 |
| Skill | 工作流和失败恢复说明 | 执行命令或注入凭据 |
| MCP / CLI bridge | 受控执行面 | 自定义插件生命周期 |
| Host credential provider | 登录、刷新、签名、secret 注入 | AI 工具语义 |

### 4.6 GitHub 能力包示例

`packages/plugin-github` 是 capability-only 插件样例：

- MCP：`https://api.githubcopilot.com/mcp/`，使用 GitHub OAuth 2.0 + PKCE。
- CLI：`gh auth status`、`gh repo list` 和 `gh api`。
- Skill：当前尚未签入 `github-workflow/SKILL.md`；Skill 是后续补充的工作流层，
  不影响 MCP/CLI 能力独立工作。

`gh auth login` 是交互式命令，不应让 AI 调用。用户先在可见终端完成登录；插件再
通过 `gh auth status` 和其他白名单命令使用现有凭据。当前 CLI schema 尚无 `auth`
字段，因此 Plugin Manager 不能主动运行登录检查；可校验的 `external-command` /
`host-credential` descriptor 定义见 6.4。

特殊 MCP（请求签名、mTLS、token exchange、厂商专用 header）不允许能力包内联
认证 JavaScript。它只能引用宿主信任的 `host-provider`，由 provider 在 MCP
transport 前完成认证，能力包和 renderer 都拿不到 secret。详细契约见 6.6。

MCP 的 `clientId` 是发布包审阅字段。实际发布 GitHub 能力包前需要换成已注册
GitHub App 的 client id；仓内样例使用
`REPLACE_WITH_GITHUB_APP_CLIENT_ID` 以避免暗示默认授权。所有 GitHub MCP 默认
`block`；写 Issue/PR、删除资源等破坏性操作必须由用户逐次确认。

## 5. 生命周期与宿主服务

### 5.1 Host Query

**现状**：`PluginPackageManager` 已经承担包发现、安装、校验、移除和资源定位；
`plugin.packages` Cordis service 只暴露 runtime plugin 需要的窄接口：

```ts
interface PluginPackageResourceService {
  available(id: string): boolean;
  subscribe(listener: () => void): () => void;
  packageFile(id: string, relativePath: string): string | null | undefined;
}
```

**不新增 `PluginCatalogService`。** UI 和 diagnostics 从已有权威来源组合只读投影：

- 安装信息：`PluginPackageManager.status()`。
- 运行信息：`PluginManifestRuntime.startup` / `diagnostics()`。
- 贡献信息：对应 registry 的实际内容。

如果多个 UI 页面重复组合字段，可以保留一个纯 projection function；它不持有状态、
不监听插件、也不成为新的生命周期所有者。

### 5.2 Activation

激活来源分为三类：

1. **startup**：声明 `activation.startup=true` 的插件随 optional plugin phase 启动。
2. **on demand**：AI tool、renderer pane、document kind 首次被访问时激活。
3. **event**：宿主允许的事件触发；插件不能自行订阅任意系统事件。

对现有 optional editors，继续使用 `createAvailabilityGatePlugin`。gate 只决定何时
调用 `ctx.plugin()`；插件开始运行的唯一方式是 Cordis apply，卸载的唯一方式是
fiber dispose。

Drawing、MindMap、Office 已经走这条路。通用 MCP/CLI bridge 仍由 composition root
手工同步到 AI registry；下一阶段应把 bridge 改成普通 Cordis plugin。不增加
coordinator、candidate snapshot 或第二套 activation 状态机。

### 5.3 Cordis Context

插件 `apply(ctx)` 直接收到 Cordis `Context`。它通过 `inject` 和公开 service 使用
宿主能力，不再包一层自定义 `PluginContext`：

- required service 通过 Cordis `inject` 声明。
- optional service 通过公开 context 查询并显式处理缺失。
- disposer 使用 `ctx.effect()` 或 apply 返回的 cleanup。
- 安装包 id、shutdown policy 等少量应用元数据通过现有 context augmentation 提供。

插件不得：

- 直接读取 `config.json`。
- 直接访问 `todos/`、`ai-workspace/conversations/`。
- 直接写入 Cordis registry。
- 通过内部 import 依赖 `packages/desktop/app/main` 或 application tree。

## 6. 安全、权限与凭据

### 6.1 Permission ids

权限声明应进入 plugin manifest，而不是分散在包解析器或 capability bridge 中：

```text
plugin.capability.skill
plugin.capability.mcp
plugin.capability.cli
plugin.credential.oauth
plugin.credential.auth-provider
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
| 自定义 auth provider | 默认不可用；必须由用户信任且显式授予 `plugin.credential.auth-provider` |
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

### 6.6 特殊 MCP 的定制认证

某些 MCP 不使用标准 Bearer token，例如请求签名、mTLS、token exchange、设备码或
厂商专用 header。这里不能允许能力包在 manifest 中指定任意 JavaScript 函数，否则
插件就能在宿主网络层读取或外传其他插件的 secret。

目标模型是 **host-owned auth provider**：

```json
{
  "auth": {
    "type": "host-provider",
    "provider": "acme-signing-v1",
    "credentialRef": "plugin:acme:remote",
    "config": {
      "region": "cn-north-1"
    }
  }
}
```

宿主只接受已注册且受信任的 provider id。provider 本身仍然是一个普通 Cordis
plugin，例如从 `app.pluginAuth` service 注册，而不是另一种插件类型：

```ts
export const provider: Plugin<unknown> = {
  name: 'acme-mcp-auth',
  inject: ['app.pluginAuth', 'app.credentials'],
  apply(ctx) {
    return ctx.effect(
      () => ctx.get('app.pluginAuth')!.register({
        id: 'acme-signing-v1',
        status: readAcmeAuthStatus,
        begin: beginAcmeAuthorization,
        prepare: signMcpRequest,
        logout: logoutAcme,
      }),
      'acme MCP auth provider',
    );
  },
};
```

概念上的 provider 契约只包含四件事：

| 方法 | 职责 |
| --- | --- |
| `status` | 返回 `authorized`、`needs-auth`、`expired` 或 `error` |
| `begin` | 由用户从 Plugin Manager 主动触发；可使用 host browser/callback API |
| `prepare` | 在 host 发起 MCP 请求前返回受限的 URL/header/TLS 变更 |
| `logout` | 清除或撤销该 credential ref，不暴露 secret |

边界规则：

1. `prepare` 只能由宿主 MCP transport 调用，不能由 renderer、普通能力包或模型调用。
2. secret 只能存在于 host credential store 和 provider 的宿主内存中；provider
   返回给 transport 的是已经准备好的请求参数，不能把明文 token 回传给能力包。
3. custom provider 必须声明版本和所需权限。provider 缺失、版本不兼容或未获用户
   信任时，MCP capability 进入 `blocked`，不会退化为匿名请求。
4. 第三方 auth provider 属于高权限代码，必须与应用/信任链一起审核；能力包不能
   在 manifest 内内联 provider 代码，也不能自行生成 `Authorization` header 绕过
   `prepare`。
5. 需要 mTLS 或签名时，transport 允许 provider 返回受限的 TLS 配置或请求签名结果，
   但私钥、签名秘密和原始请求仍由宿主持有。
6. 如果某个厂商只能通过自己的云端 broker 完成认证，host 可把 MCP 请求代理到该
   broker；能力包只声明 broker-backed auth provider，不持有 broker secret。

当前实现只有内置 OAuth 2.0 + PKCE，`host-provider` 和 bearer 仍是明确的目标设计，
不能在 UI 中宣称为已完成能力。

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
- capability / contribution 列表。
- 权限、凭据和授权状态，以及对应的登录/退出操作。
- activation state、最近错误、restart/disable。

Renderer 的加载路径保持 lazy：

1. renderer 先读 composed contribution manifest。
2. 只为当前可见/需要的 payload 生成加载请求。
3. `PluginRendererHost` 按 pluginId + payloadId 动态 import，并管理 styles/cache。
4. capability-only 插件没有 renderer payload，也不进入 payload 加载列表。

### 7.1 Plugin capability IPC

渲染层通过 `window.todoList.app.pluginCapabilities` 读取状态、触发授权或退出登录：

```ts
window.todoList.app.pluginCapabilities({ action: 'status' })
window.todoList.app.pluginCapabilities({
  action: 'authorize',
  pluginId: 'github',
  capabilityId: 'remote',
})
window.todoList.app.pluginCapabilities({
  action: 'logout',
  pluginId: 'github',
  capabilityId: 'remote',
})
```

授权完成后 AI registry 会重新注册插件能力包；下一次 MCP 连接会读取新的 access
token。IPC 只返回认证状态，不返回 credential secret。

## 8. Mod 组合层

Mod 只是未来的可选组合层，不是插件运行时的一部分，也不是外部 Claude Mode 集成点。
首版插件机制不依赖 Mod，也不会因为缺少 Mod 而无法安装、启动或卸载插件：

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
  public capability and package DTOs
  permission ids
  public IPC DTOs

packages/plugin-management
  package discovery/install/verify
  package catalog and resource locator

packages/desktop/app/main/cordis
  package resource service
  host service registration

packages/desktop/app/main/plugin-capabilities
  MCP/CLI declaration parser
  host-owned OAuth provider
  Cordis capability bridge plugin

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
- **待完成**：为 UI 和 diagnostics 提供纯 projection function，从现有 install /
  runtime / registry 数据组合展示；不新增 `PluginCatalogService`。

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
- **待完成**：增加 host-owned auth provider registry；provider 以 Cordis plugin
  注册，只向 host MCP transport 暴露 `status/begin/prepare/logout`，不向能力包暴露
  secret。
- **修改方向**：MCP/CLI 注册直接放在同一个 Cordis plugin 的 `apply()` / cleanup
  中，不生成 candidate contribution set，也不增加原子回滚层。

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

- 仅作为后续产品能力，不是 Cordis 插件机制的前置条件。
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
10. 不存在第二套 `PluginInstance`、activation transaction 或通用 extension-point
    adapter 框架；运行时生命周期由 Cordis fiber 唯一提供。
11. 特殊 MCP 认证只能通过宿主信任的 auth provider 完成；能力包和 renderer 均无法
    读取 token、私钥或其他 credential secret。

## 12. 开放问题

1. 第三方插件是否要求发布签名，还是先接受离线 ZIP + digest？
2. 插件私有配置是否并入 `config.json`，还是拆成 `userData/plugin-config.json`？
3. Mod 是否进入首版，还是等统一 capability registry 稳定后再做？
4. MCP 支持范围是否只保留 Streamable HTTP，还是补 stdio / SSE？
