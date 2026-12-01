# Plugin AI capabilities: MCP and CLI

## Scope

插件包可以在自己的 `documentPlugin.capabilities.aiCapabilities` 里声明两类能力：

- `mcpServers`: 一个 Streamable HTTP MCP endpoint，可声明 OAuth 2.0 授权。
- `cli`: 一组固定 argv 命令桥，例如 GitHub CLI。

主进程扫描 `document-plugin-inventory.json`，只把**已安装**插件映射成
`AIMcpServerContribution` 或 `AIToolContribution`。插件卸载后能力同步消失。

## GitHub 示例

`packages/plugin-github` 是能力包样例：

- MCP: `https://api.githubcopilot.com/mcp/`，使用 GitHub OAuth 2.0 + PKCE。
- CLI: `gh auth status`、`gh repo list` 和 `gh api`。

`gh auth login` 是交互式命令，不应让 AI 调用。用户先在终端完成登录；
插件再通过 `gh auth status` 和其他白名单命令使用现有凭据。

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
