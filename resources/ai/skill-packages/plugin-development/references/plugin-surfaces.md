# AI待办插件扩展面

## 选择最小扩展面

| 需求 | 扩展方式 | 主要文件 |
| --- | --- | --- |
| 新文档格式或编辑器 | 可选文档插件 | `packages/plugin-editor-*`、`packages/contracts/src/renderer-contributions.ts` |
| 新模型工具、提示词、技能、上下文或 MCP 服务 | AI 能力包 | `packages/contracts/src/ai-contributions.ts`、`packages/desktop/app/main/ai/domain-tools.ts` |
| 新的长期后台服务 | Cordis 功能插件 | `packages/kernel/src/manifest.ts`、`packages/desktop/src/index.ts` |
| 新渲染面板、设置或编辑器入口 | 渲染贡献 manifest | `packages/contracts/src/renderer-contributions.ts`、`packages/app-ui` |

优先使用渲染贡献，不要新增宿主专用分支。优先使用 AI 能力包，不要把功能专用
工具名硬编码进 AI runtime。

## 文档插件清单

1. 创建或扩展一个包，并在 `package.json` 中声明
   `todoPackage.documentPlugin`。
2. 从声明的 `manifestExport` 导出 `RendererContributionManifest`，为贡献 ID、
   文档类型、文件扩展名、默认标题和懒加载键分配稳定值。
3. 从声明的渲染入口导出 `DocumentEditorPayload`，把 `Editor`、创建/删除/
   重命名、焦点处理和可选预览/工具展示放在同一边界内。
4. 仅把渲染层无法负责的能力放进主进程 runtime 插件：文件存储、IPC、可用性
   门控、AI 工具/MCP 和生命周期副作用。
5. 通过 `DocumentEditorBackendRegistry` 注册文档文件类型，不要在
   `DocumentsView` 中特殊处理格式。
6. 在现有 composition root 注册可选 runtime 插件。安装状态必须只控制一个
   Cordis 子 fiber；卸载时必须移除 IPC、工具、提示词、技能、上下文和 MCP 服务。
7. 运行 `pnpm build`，确认生成的 inventory 和暂存包包含新 ID、渲染入口、
   manifest 元数据、资源及 SHA-256 值。

插件 `skills/` 目录下的资源会复制进文档插件载荷，并且只在插件已安装时作为
文件型技能暴露。这个位置适合插件自带的 AI 工作流；只有确实需要降级方案时，
才把同一工作流再实现成程序化贡献。

## AI 能力包清单

- 返回一个 `AICapabilityPack`，只包含当前功能拥有的能力。
- 工具 schema 属于功能包；权限层级和审批仍归宿主负责。
- 在插件 fiber 中用 `ctx.effect` 注册能力包，确保自动释放。
- 测试激活、停用、重复 ID、依赖不可用和会话能力刷新。

## 存储与命名

- 稳定 ID 使用小写 kebab-case。
- 不要从任务标题推导任务目录。
- 通过 `TaskMetaStore` / `TaskDirectoryStore` 解析任务文件。
- 插件拥有的新文档文件仍应位于任务目录内。
- 用户配置放在 `userData/config.json`；任务数据放在 `todo.json` 或任务文件中。
