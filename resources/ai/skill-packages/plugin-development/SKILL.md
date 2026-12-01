---
name: plugin-development
description: 开发和调试 AI待办插件，包括文档编辑器、渲染贡献、AI 能力包和 Cordis 功能插件。
metadata:
  short-description: 安全开发 AI待办插件
---

# AI待办插件开发

当任务涉及新增或修改 AI待办文档编辑器、渲染贡献、AI 工具/技能/提示词包、
MCP 能力或 Cordis 功能插件时，使用本技能。

## 明确工作区边界

- `WorkTree` 指 Git worktree，不是产品名称。产品名称统一写作“AI待办”。
- 如果当前已经在 Codex 创建的 Git worktree 中，直接使用当前检出；需要与
  主工作区隔离时，再为插件任务创建专用 worktree，不要在 worktree 内重复创建。
- 修改契约或存储前先阅读仓库根目录的 `AGENTS.md`。
- 先用 `codegraph status --no-color`，再查询真实用户流程或精确符号。用 `rg`
  交叉检查 IPC 字符串、Electron 事件、动态导入和 React 接线。
- 优先修改所属插件及其组合入口，不要把格式专用分支塞进 `DocumentsView`
  或无关的宿主组件。
- 文档插件 ZIP 只能在当前构建已经在
  `out/renderer/document-plugin-inventory.json` 中声明其 ID 和校验和时安装。
  新插件 ID 仍需要宿主组合和构建，不能把任意第三方 ZIP 描述成热加载插件。
- 测试时保护任务文件、用户配置和主程序 profile 状态。

先阅读 [插件扩展面](references/plugin-surfaces.md) 选择最小合适的扩展方式。
开发文档编辑器时，直接使用该参考中的实现清单。

## 推荐实现顺序

1. 在 `packages/contracts` 中定义或扩展运行时无关契约。
2. 在 `packages/*` 中通过公开导出实现功能包。
3. 通过现有 manifest/composition 路径注册渲染贡献或可选 Cordis 插件。
4. 为契约、生命周期和失败路径补聚焦单测。
5. 先运行边界和类型检查，再投入 UI 调试。

最低反馈闭环是 `pnpm check:boundaries`、`pnpm typecheck` 和相关
`pnpm vitest run`。修改渲染贡献时运行 `pnpm manifests:check`。

## 不影响主程序地调试

启动任何实例前先阅读 [隔离调试](references/debugging.md)。先构建应用，再使用
随技能提供的启动器：

```powershell
$skill = Join-Path $HOME '.agents\skills\plugin-development'
pnpm build
node "$skill\scripts\start-isolated.mjs" --repo .
```

启动器会创建唯一的 Electron `user-data-dir`，在其中写入独立的 `config.json`
并把 `dataDir` 指向该 profile 下的目录，同时启用独立 CDP 端口。不要在 AI待办
主 profile 上调试，也不要修改用户正在使用的 `todos/` 或
`document-plugins/`。

只有需要可重复 profile 时才使用 `--profile <干净目录>`。`--cleanup` 会在退出后
删除自动生成的 profile。

## 最终验收使用构建产物

不要用 electron-vite 源码 dev server 或直接执行插件 TypeScript 作为最终证明。
最终验证必须运行编译后的 `out/` 或打包后的可执行文件：

```powershell
pnpm build
pnpm dist:dir
node "$skill\scripts\start-isolated.mjs" --app "dist\win-unpacked\AI待办.exe"
```

验证真实用户流程：安装或启用插件，创建/打开相关内容，执行 AI 或 IPC 操作，
重启一次，并从保留的调试数据目录确认结果。报告所有未能运行的检查。
