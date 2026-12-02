# Plugin AI capabilities: MCP and CLI

## Scope

插件包可以在 `package.json#todoPackage.plugin.capabilities.aiCapabilities`
（能力包也可以直接使用 `todoPackage.plugin.capabilities`）里声明两类执行能力：

- `mcpServers`: 一个 Streamable HTTP MCP endpoint，可声明 OAuth 2.0 授权。
- `cli`: 一组固定 argv 命令桥，例如 GitHub CLI。

`PluginPackageManager` 只读取打包时生成的 `plugin-package-inventory.json` 并管理
安装状态。MCP/CLI 的运行注册应放在普通 Cordis plugin 中：`apply(ctx)` 把**已安装**
插件的声明桥接为 `AIMcpServerContribution` 或 `AIToolContribution`，cleanup /
fiber dispose 时撤销。应用不再定义另一套 Plugin 或 activation transaction。

当前通用 bridge 仍由 composition root 手工同步，这是待迁移实现；收敛方向是把它
改成 Cordis plugin，而不是再增加 manager 或 coordinator。

Skill 是另一类贡献，不属于 `aiCapabilities` 执行面。插件可以在根目录提供
`skills/<skill-id>/SKILL.md`，并在自己的 Cordis runtime plugin 中通过
`AICapabilityPack.skills` 注册。Skill 负责工作流说明，MCP/CLI 负责实际执行。

责任边界：

| 层 | 负责 | 不负责 |
| --- | --- | --- |
| Plugin package | 发布文件、manifest、digest、权限声明 | Cordis fiber 生命周期 |
| Cordis plugin | apply、service 注入、effect 注册与 dispose | 包安装与凭据存储 |
| Skill | 工作流和失败恢复说明 | 执行命令或注入凭据 |
| MCP / CLI bridge | 受控执行面 | 自定义插件生命周期 |
| Host credential provider | 登录、刷新、签名、secret 注入 | AI 工具语义 |

## GitHub 示例

`packages/plugin-github` 是能力包样例：

- MCP: `https://api.githubcopilot.com/mcp/`，使用 GitHub OAuth 2.0 + PKCE。
- CLI: `gh auth status`、`gh repo list` 和 `gh api`。

`gh auth login` 是交互式命令，不应让 AI 调用。用户先在终端完成登录；
插件再通过 `gh auth status` 和其他白名单命令使用现有凭据。当前 CLI schema 尚无
`auth` 字段，因此 Plugin Manager 不能主动运行登录检查；可校验的
`external-command` / `host-credential` descriptor 定义见
[`plugin-platform.md`](./plugin-platform.md#64-cli-认证声明)。

特殊 MCP（请求签名、mTLS、token exchange、厂商专用 header）不允许能力包内联
自定义认证 JavaScript。它只能引用宿主信任的 `host-provider`，由 provider 在 MCP
transport 前完成认证，能力包和 renderer 都拿不到 secret。详细契约见
[`plugin-platform.md`](./plugin-platform.md#66-特殊-mcp-的定制认证)。

MCP 的 `clientId` 是发布包审阅字段。实际发布 GitHub 能力包前需要换成
已注册 GitHub App 的 client id；仓内样例使用 `REPLACE_WITH_GITHUB_APP_CLIENT_ID`
以避免暗示默认授权。

## Security rules

- OAuth 凭据保存在 `userData/config.json` 的 `pluginCredentials`，不进入
  `dataDir`，也不出现在 `publicView()`。
- 授权回调只监听 `127.0.0.1` 随机端口，校验 `state`，并使用 PKCE。
- `http://` 只允许 localhost 回调或本地 MCP endpoint；远端 endpoint 必须是 HTTPS。
- CLI 桥不经过 shell。`command` 来自审阅过的插件清单，模型只能提供追加的
  `args` 字符串数组。
- MCP OAuth 当前使用扁平 `oauth2` 字段；统一 `auth.type`、
  `external-command` 和 `host-credential` 仍是目标设计，不应在文档或 UI 中宣称
  已经可用。
- 特殊 MCP auth 必须通过 host-owned provider；当前尚未实现 `host-provider`，
  不能让插件在 manifest 中携带任意认证代码。
- 所有插件 MCP 默认 `block` 权限；CLI 工具未显式声明 `auto` 时也是 `block`。
- 破坏性 GitHub 操作（写 issue/PR、删除资源等）应声明 `block`，由用户逐次确认。

## IPC

渲染层可以通过 `window.todoList.app.pluginCapabilities` 读取状态、触发授权或退出登录：

```ts
window.todoList.app.pluginCapabilities({ action: 'status' })
window.todoList.app.pluginCapabilities({ action: 'authorize', pluginId: 'github', capabilityId: 'remote' })
window.todoList.app.pluginCapabilities({ action: 'logout', pluginId: 'github', capabilityId: 'remote' })
```

授权完成后 AI registry 会重新注册插件能力包；下一次 MCP 连接会读取新的 access token。
