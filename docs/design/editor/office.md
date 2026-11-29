# Office 集成

本文面向桌面端维护者和 PR 审阅者。当前交付入口是任务中的本地文件链接，适用格式为 DOCX、XLSX 和 PPTX。编辑与保存由 GenOffice 的 npm 运行时提供。

## 系统上下文

```mermaid
flowchart LR
    Task["任务详情"] -->|"打开本地链接"| IPC["Electron 主进程"]
    Settings["设置 · 插件管理"] -->|"安装或卸载 ZIP"| Store["DocumentPluginStore"]
    IPC -->|"查询安装状态"| Store
    IPC -->|"创建编辑窗口"| Editor["GenOffice 编辑窗口"]
    Store -->|"通过 app 协议提供已安装页面"| Editor
    Editor -->|"preload 与 GenOffice IPC"| Host["GenOffice 主进程适配器"]
    Host -->|"读取与保存"| File["本地 Office 原文件"]
```

## 模块职责

| 模块 | 职责 |
| --- | --- |
| `packages/desktop/app/main/ipc/document-handlers.ts` | 从已保存的链接记录解析文件，通过文件存在性检查后调用 Office 打开器。 |
| `packages/plugin-editor-office/src/open-document.ts` | 按格式创建窗口、配置隔离会话、聚焦已有窗口，协调保存确认与关闭。 |
| `packages/plugin-editor-office/src/host.ts` | 暴露 GenOffice npm 运行时的主进程入口。 |
| `packages/desktop/app/main/document-plugin-store.ts` | 根据宿主库存核对文件清单和 SHA-256，管理已安装的渲染资源。 |
| `scripts/stage-document-plugins.mjs` | 从 Vite 清单收集三个入口的依赖，生成 ZIP 和宿主库存。 |

## 运行流程与失败处理

1. 用户在任务中打开文件链接。主进程用链接 ID 查找记录，解析 `file:` URL 并检查文件是否存在。路径无效时向任务界面返回错误。
2. 精简构建查询 Office 插件安装状态。未安装时由系统处理本地文件链接。已安装时，Office 窗口通过应用协议读取已安装的渲染资源。
3. GenOffice 在独立的 Electron 会话中通过对应 preload 打开文件。窗口按格式复用，重复打开同一文件时聚焦已有窗口。同格式的另一个文件需要先关闭当前文档。
4. 保存操作由 GenOffice 写入链接指向的文件。关闭窗口和卸载插件都调用 GenOffice 的未保存检查。用户取消关闭时，卸载返回失败并保留插件资源。

## 部署与设计决策

- **运行时通过 npm 交付。** 主进程按需加载 `@bitclub.ai/opendesk-office`。渲染页面和 preload 由 Vite 构建。离线 ZIP 携带独立发布的编辑器页面及渲染依赖。
- **任务保存文件链接。** 任务记录保留文件位置，编辑器通过原路径读写。文件在系统中移动后，打开操作会提示路径失效。
- **沿用宿主库存。** 精简构建用随应用发布的库存校验 ZIP，以便安装时拒绝缺失或不匹配的文件。安装后的资源通过应用协议加载，两个媒体协议用于加载 Word 和 PowerPoint 文档内的图片。
- **卸载与打开互斥。** 卸载等待已开始的打开操作，然后关闭现有编辑窗口。卸载完成后，新的 Office 链接按未安装状态处理。

## 验收场景

| 场景 | 预期结果 | 证据状态 |
| --- | --- | --- |
| 选择正式发布的 Office ZIP | 三个编辑器页面安装到用户插件目录 | Electron 测试已通过 |
| 同一进程卸载后重装 | 已安装状态及磁盘目录随操作更新 | Electron 测试已通过 |
| 从任务打开 DOCX、XLSX、PPTX | 各自加载原文件内容 | 待验证，首次 DOCX 实测发现主进程依赖导入错误 |
| 修改、保存、关闭后重开 | 原文件内容更新，重开可看到修改 | 待验证 |
| 有未保存修改时卸载并取消关闭 | 保持窗口与插件资源可用 | 待验证 |
| 文档含内嵌媒体，设备离线 | 仍能从本地加载媒体 | 待验证 |

## 目标

让用户从任务打开并编辑本地 Word、Excel 和 PowerPoint 文件，保存时将修改写回原文件。编辑器通过 GenOffice npm 包运行，离线插件安装沿用应用的 ZIP 管理流程。

## 当前实现

任务的本地文件链接由主进程解析并检查目标文件。对于 `.docx`、`.xlsx` 和 `.pptx`，应用按需加载 Office 主进程入口，按扩展名选择 GenOffice 编辑器。其他文件继续交给系统打开。

Vite 为三种格式分别构建编辑器页面和 Electron preload。编辑窗口使用独立的 Electron 会话，每种格式同时打开一个文档。打开同一个文件时聚焦当前窗口，关闭窗口前调用 GenOffice 的未保存检查。

Electron 启动前注册 Word 和 PowerPoint 的本地媒体协议。离线网络策略允许这两个协议，以便编辑器在独立会话中加载文档内嵌图片。

## 离线插件生命周期

离线 ZIP 包含三个编辑器页面及其专用渲染资源。设置中的插件管理页沿用宿主的 ZIP 校验和安装流程。精简构建根据 Office 插件的安装状态决定是否使用内置编辑器，并在编辑窗口的独立会话中通过应用协议读取已安装资源。卸载会先等待正在打开的窗口，再检查未保存的文档。用户取消关闭时，应用保留已安装的插件。该行为仍需在 Electron 中实测。

## 验证状态

Electron 生产构建、主进程类型检查、包边界检查以及链接和文档处理单元测试已有通过记录。Electron 端到端测试已使用发布 ZIP 验证一次运行内的安装、卸载和重装，并检查三个编辑器页面已落盘。三种格式的实际打开、修改、保存和重开仍需验证。
