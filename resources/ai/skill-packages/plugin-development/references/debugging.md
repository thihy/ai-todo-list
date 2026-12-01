# AI待办插件隔离调试

## Git worktree 隔离

`WorkTree` 指 Git worktree。需要把插件改动与主工作区隔开时，可从主仓库创建
专用 worktree：

```powershell
git worktree add ..\ai-todo-plugin-<name> -b codex/plugin-<name>
cd ..\ai-todo-plugin-<name>
pnpm install
pnpm build
```

如果当前会话已经在 Codex 创建的 Git worktree 中，直接使用当前目录，不要再次
嵌套创建。`pnpm install` 仅在当前 worktree 尚未安装依赖时执行。

完成或放弃任务后，确认改动已保存，再清理 worktree：

```powershell
git worktree remove ..\ai-todo-plugin-<name>
```

不要把调试 profile 提交进 Git worktree。

## 隔离契约

一次调试必须同时隔离：

- Electron profile：`--user-data-dir=<调试 profile>`
- 应用数据：`<调试 profile>/config.json` 中的
  `dataDir: <调试 profile>/data`

启动器会设置 `ELECTRON_ALLOW_MULTI_INSTANCE=1`，避免调试实例与用户正在运行的
AI待办进程争抢单实例锁。除非场景明确需要脱敏测试数据，否则不要复制主 profile
中的 API Key、对话、任务、权限、已安装插件或 `document-plugins/`。

## 构建产物调试循环

先构建；调试器不会启动 Vite 源码 dev server：

```powershell
pnpm build
node "$HOME\.agents\skills\plugin-development\scripts\start-isolated.mjs" --repo .
```

脚本会针对 `out/main/index.js`、`out/preload` 和 `out/renderer` 启动
`electron .`，并输出 profile、数据目录、日志路径和 CDP URL。涉及视觉或 DOM
行为时，用 CDP URL 检查渲染进程。

建议检查：

- 确认窗口 URL 是渲染后的应用，而不是 `ELECTRON_RENDERER_URL` dev-server 地址。
- 检查 `<profile>\todo-list.log` 中的注册、插件加载、MCP、IPC 和关闭失败。
- 确认 `<profile>\data\todos` 中只有测试夹具任务。
- 确认主程序数据目录中没有出现测试任务或测试文档。

## 打包程序验收

最终验收必须使用打包文件：

```powershell
pnpm build
pnpm dist:dir
node "$HOME\.agents\skills\plugin-development\scripts\start-isolated.mjs" --app "dist\win-unpacked\AI待办.exe"
```

便携安装场景改为把已安装的 AI待办可执行文件传给 `--app`。不要把源码 `tsx`
入口、直接导入编辑器组件或 dev server 作为最终证明。

## 场景矩阵

只测试覆盖改动面的最小矩阵：

1. 全新隔离 profile：插件不存在或不可用，然后安装/启用插件。
2. 启用状态：创建或打开受影响内容，执行真实用户操作。
3. 重启：确认安装状态、文件和配置仍然存在。
4. 停用/卸载：确认编辑器、工具、技能和 IPC handler 从活动 runtime 移除，
   且不删除用户文档。
5. 失败路径：缺少依赖、元数据错误、哈希不匹配或 MCP 服务不可用时，显示可见
   错误，而不是静默降级。

交付时记录实际调试 profile 路径和相关日志行。收集证据后，用 `--cleanup` 或
经过确认的精确路径删除调试 profile。
