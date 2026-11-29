# Office 编辑器设计

## 产品入口

任务的文档工作区支持 Word（DOCX）、Excel（XLSX）和 PowerPoint（PPTX）。新建或选中文档时，编辑器显示在任务的文档标签内。全屏编辑只改变工作区布局，保留当前编辑器实例和未保存内容。

Office 文件保存在任务目录中，稳定 UUID 记录在任务的 `todo.json` 中。普通本地文件链接由系统关联程序打开。

## 组件边界

```mermaid
flowchart LR
    Task["任务文档标签"] --> IPC["文档 IPC"]
    IPC --> Host["Office 嵌入宿主"]
    Host --> Guest["独立会话中的编辑器 webview"]
    Guest --> File["任务目录中的 Office 文件"]
    Store["已安装插件资源"] --> Guest
```

- 文档 IPC 使用任务 ID 解析任务目录，校验文件名、格式和文件类型，再为主窗口预备编辑器。
- Office 宿主仅接受主窗口发起、与预备会话匹配的 webview，使用隔离的会话和对应格式的 preload。编辑器页面由应用协议从已安装插件资源加载。
- GenOffice 负责编辑与保存，修改写入任务目录中的 Office 文件。自动保存默认开启。切换文档及退出应用时，编辑器可提示处理未保存修改。

## 发行与安装

发行包内提供 Office 插件资源。应用启动时根据插件库存和 SHA-256 校验安装，用户可以在「设置 → 插件管理」中卸载，或从发行包内的资源重新安装。应用记住卸载选择。Office 编辑页面及其样式、脚本和字体资源由本地构建产物交付。

Office 基于 GenOffice。依赖版本及许可证见[开源软件清单](../../../OPEN_SOURCE.md)。
