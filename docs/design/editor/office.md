# Office 编辑器设计

## 目标与范围

本文说明 Office 文档在任务工作区中的产品入口、插件形态、运行时边界、保存一致性、
安全约束和验收标准。目标读者是实现者、测试者和 PR 审阅者。

适用范围：

- 支持 DOCX、XLSX 和 PPTX。
- 入口固定在任务的文档工作区。
- 编辑器由应用安装的 Office 文档插件提供。
- 文件保存在任务目录，文档 UUID 记录在 `todo.json`。

不在当前范围内：

- 不恢复独立 Office 编辑窗口的产品入口。
- 不把普通本地文件链接改成 Office 任务文档。`file:` 链接继续交给系统处理。
- 不引入数据库、迁移链或旁路文档正文存储。
- 不承诺与 Microsoft Office 完全一致的复杂排版、公式和宏能力。

## 设计结论

### Office 文件是任务文档

新建 Office 文件时，主进程在任务目录中创建合法的 OOXML 容器，并按普通文档方式
登记：

```text
{dataDir}/todos/{taskDir}/
  todo.json
  Word 文档.docx
  Excel 工作簿.xlsx
  PowerPoint 演示文稿.pptx
```

`todo.json` 的 `documents` 数组保存稳定文档 UUID 和当前文件名。重命名只改变
`fileName`，UUID 保持不变。任务与目录的关联仍由 `todo.json` 中的任务 ID 决定。

### 编辑器运行在内嵌 webview

Office 插件导出一个 React 文档载荷。载荷在任务文档区域创建 Electron `webview`，
再由固定页面、preload、独立会话和 GenOffice 宿主完成编辑：

```text
DocumentsView
  └─ Office document payload
       └─ <webview>
            ├─ app://todo-list/office-{word|sheets|slides}.html
            ├─ office-{word|sheets|slides}.cjs preload
            ├─ partition: office-editor
            └─ GenOffice editor runtime
```

该结构保留 GenOffice 对 preload、媒体协议、未保存状态和关闭确认的既有约束，同时
让编辑器留在任务标签页内。

### 同一时间只有一个活动 Office 标签

任务可以保存多个 Office 文档，但文档工作区只挂载当前选中的编辑器。切换标签、
新建文档、切换任务、进入或退出全屏、升级或卸载插件前，必须先通过编辑器退出守卫。

不隐藏挂载所有 Office 标签。多个 Chromium guest 和 GenOffice 引擎长期常驻会放大
内存占用，也会增加会话恢复和退出确认的复杂度。

### 文件系统仍是唯一正文来源

Office 正文只保存在任务目录的 `.docx`、`.xlsx` 或 `.pptx` 文件中。`todo.json`
只保存任务字段、文档 UUID 和文件名。版本面板、缓存目录或数据库都不能成为正文的
第二份权威副本。

## 用户流程

### 安装与重装

1. 构建过程把 Office 插件资源写入 `plugin-packages`。
2. 应用启动时，`PluginPackageManager.initialize()` 读取插件库存。
3. 已安装目录必须带有匹配当前版本的 `.ready` 指纹，且每个文件通过 SHA-256 校验。
4. 未安装且用户没有明确卸载时，应用从内置插件资源自动安装。
5. 用户卸载后保留 `.removed` 标记，后续启动不会自动装回。
6. 设置页仍可从内置资源重装，也可选择本地 ZIP 作为恢复入口。

插件安装或卸载后，文档工作区刷新状态，不需要重启应用。卸载插件不能删除任务中的
Office 文件。

### 新建文档

1. 用户打开“新增文档”。
2. 只有已安装且载荷可用的 Word、Excel 或 PowerPoint 入口可见。
3. 用户选择格式后，主进程调用 `document.create`。
4. 主进程创建对应 OOXML 模板，并分配不冲突的文件名。
5. 文件写入成功后登记文档 UUID。
6. UUID 登记失败时删除刚创建的文件，避免留下半成品。
7. 工作区刷新标签并选中新文档。

### 打开文档

1. 目录扫描发现 `.docx`、`.xlsx` 或 `.pptx`。
2. 文档工作区显示对应标签。
3. 插件可用时，选中标签动态加载 Office 载荷。
4. 插件不可用时，标签继续可见，编辑区域显示安装提示。
5. 文件不存在、越出任务目录、扩展名不匹配或读取失败时显示错误，不创建替身文件。

### 导入本地文档

导入表示把文件复制进任务目录，外部原文件不参与后续编辑。

1. 用户选择 `.docx`、`.xlsx` 或 `.pptx`。
2. 主进程检查对应编辑器可用。
3. 文件复制到任务目录，同名时追加后缀。
4. 新文件登记稳定文档 UUID。
5. 原文件保持不变，任务中的副本成为唯一编辑对象。

普通本地文件链接仍由系统关联程序打开。把链接转换为任务文档需要单独设计。

### 保存

1. GenOffice 将修改写回任务目录中的正式文件。
2. 保存成功后刷新文档索引、广播内容变化，并进入任务目录的 Git 自动提交队列。
3. 保存失败时保留编辑器与未保存状态，不关闭文档。
4. 内嵌编辑器不能通过“另存为”改变任务文档的关联路径。
5. 需要导出副本时，应明确作为导出操作处理，不能悄悄替换原文档。

## 系统边界

```mermaid
flowchart LR
    Task["任务文档工作区"] --> Payload["Office 文档插件载荷"]
    Payload --> Guest["内嵌 Office webview"]
    Guest --> Preload["Office preload"]
    Preload --> Embedder["Office embedder / GenOffice 宿主"]
    Embedder --> Files["任务目录中的 Office 文件"]
    Embedder --> Meta["todo.json 文档 UUID"]
    Embedder --> Git["todos Git 自动提交"]
    Packages["PluginPackageManager"] --> Payload
    Packages --> Guest
    IPC["document.* IPC"] --> Files
    IPC --> Meta
```

职责边界：

| 模块                   | 职责                                                         |
| ---------------------- | ------------------------------------------------------------ |
| `PluginPackageManager` | 插件库存、安装、校验、卸载、状态广播                         |
| `document.* IPC`       | 创建、读取、写入、导入、打开授权和关闭请求                   |
| `DocumentsView`        | 标签选择、新建菜单、插件状态和退出守卫                       |
| Office payload         | 动态加载编辑器、创建 webview、暴露关闭确认                   |
| Office embedder        | 固定会话、页面与 preload 白名单、GenOffice 宿主和 guest 管理 |
| GenOffice              | 解析、编辑、保存和未保存检查                                 |
| 任务目录与 Git         | Office 正文、文件 UUID 和可恢复历史                          |

主要实现位置：

- `packages/plugin-management/src/plugin-package-manager.ts`
- `packages/desktop/app/main/ipc/document-handlers.ts`
- `packages/desktop/app/main/index.ts`
- `packages/plugin-editor-office/src/embed-document.ts`
- `packages/plugin-editor-office/src/renderer/payload.tsx`
- `packages/documents/src/renderer/components/DocumentsView.tsx`

## 运行时模型

### 打开授权

渲染层只能通过 `document.openOffice(todoId, fileName)` 请求打开文档。主进程执行：

1. 调用方必须是主窗口。
2. Office 插件必须已安装且可用。
3. 文件名必须通过安全文件名检查。
4. 文件扩展名必须属于 DOCX、XLSX 或 PPTX。
5. 任务目录通过真实任务 ID 解析。
6. 目标必须是任务目录中的普通文件。

校验通过后，embedder 为对应格式准备固定页面、preload、会话和一次性的 webview
附加授权。授权未在短时间使用的，必须自动失效。

### guest 绑定

`will-attach-webview` 和 `did-attach-webview` 共同完成绑定：

- 页面、partition 和 preload 必须匹配准备阶段的授权。
- HTML 不能自带 preload。
- 不匹配的附加请求直接取消。
- guest 附加后禁止新窗口、页面导航和重定向。
- guest 销毁后从活动集合中移除。

当前 `prepare()` 会在开发用 guest URL 中携带文件路径。下一轮安全加固应改为只传递
随机 `openId`，由 preload 在受信任主进程中换取路径，避免路径进入渲染层 URL。

### 内容通道

Office 载荷声明 `managesContent: true`。文档工作区因此不调用普通文本的
`document.read`，也不会把整份 Office 文件转成 Base64 后传入 React 树。

`document.read` 和 `document.write` 仍服务于测试、导入后处理、AI 工具及其他非内嵌
路径。它们继续执行格式检查、OOXML 主部件验证和版本冲突检查。

### 退出守卫

Office 载荷通过 `beforeExit()` 调用 `document.closeOffice()`。文档工作区把该函数
注册为当前编辑器退出守卫，所有可能导致 webview 卸载的入口都必须等待该守卫：

- 标签切换。
- 新建或导入后自动切换。
- 任务切换。
- 进入或退出全屏。
- 卸载插件。
- 关闭应用。

用户取消关闭时，原标签、编辑器、文件路径和未保存内容必须保持可用。应用退出时，
主进程再次调用 `closeAll()`，不能只依赖 React 生命周期。

## 安全边界

主窗口是唯一允许创建 Office webview 的宿主。安全约束包括：

- 只接受准备阶段登记的页面 URL 与 partition。
- 渲染页面不能自行指定任意 preload。
- `nodeIntegration` 必须关闭。
- `contextIsolation`、`sandbox` 和 `webSecurity` 必须开启。
- 禁止 `allowpopups`、`disablewebsecurity` 和非应用协议导航。
- guest 新窗口统一拒绝，外部链接交给系统处理。
- 插件页面、脚本、样式、字体和媒体全部来自已校验的本地安装目录。
- Office 会话不依赖远程 CDN，普通 HTTP 和 HTTPS 请求应被阻止。
- GenOffice 本地媒体协议只暴露任务文档需要的资源。

插件包安装继续使用临时目录和原子改名。ZIP 解包必须拒绝缺失文件、错误摘要、超大
文件和路径穿越。

## 保存与一致性

Office 有两类写入路径：

1. GenOffice 直写正式文件，服务于内嵌编辑器。
2. `document.write` 接收 Base64，服务于测试、导入后处理和 AI 工具。

两条路径共享同一个任务目录、文件名和文档 UUID。写入完成后都要让文档索引失效、
广播内容变化，并安排 Git 自动提交。

Office 是二进制容器，不能在文件尾部追加 Markdown 式版本记录，也不能把正文写入
`todo.json`。Office 历史依赖任务目录 Git 中的文件版本。

### 外部修改

Office 文件可能在应用外被修改、移动或删除。设计门禁如下：

| 情况                           | 必须的行为                   |
| ------------------------------ | ---------------------------- |
| 文件被修改且编辑器干净         | 提示或刷新到磁盘内容         |
| 文件被修改且编辑器有未保存内容 | 保留当前编辑、重新加载或取消 |
| 文件被移动或删除               | 显示明确错误，不创建替身文件 |
| 保存前发现磁盘指纹变化         | 不覆盖外部改动，先解决冲突   |
| 保存失败                       | 保留未保存状态和原文件       |

GenOffice 直写路径没有 `document.write` 的 `expectVersion`。在完成保存前指纹比较、
临时文件替换或可靠保存完成信号之前，不能宣称已具备完整的跨进程冲突保护。

## 插件生命周期

### 安装

- 安装前校验插件版本、文件清单、相对路径、单文件大小和 SHA-256。
- 使用临时目录写入，完成后原子改名。
- 安装完成立即广播状态变化。
- 文档工作区刷新载荷和新增菜单。

### 卸载

- 先阻止新的 Office 打开请求。
- 请求活动编辑器关闭。
- 用户取消时，卸载失败并保留插件。
- 关闭成功后移除插件目录并写入 `.removed` 标记。
- 已存在的 Office 标签和文件继续保留。
- 重新安装后，同一文档标签必须能重新打开原文件。

### 应用退出

退出流程先等待 Office `closeAll()`。任何编辑器仍未保存或用户取消关闭时，退出流程
中止。全部通过后再释放插件运行时、提交任务 Git 并销毁窗口。

## 错误与恢复

| 错误               | 用户可见结果     | 系统行为                       |
| ------------------ | ---------------- | ------------------------------ |
| 插件未安装         | 标签显示安装提示 | 不发送打开请求，不删除文件     |
| 插件版本不匹配     | 安装失败         | 不覆盖现有插件                 |
| 插件资源损坏       | 插件状态不可用   | 清理损坏安装目录，保留任务文件 |
| OOXML 主部件不匹配 | 打开或保存失败   | 不覆盖原文件                   |
| guest 加载失败     | 显示失败与重试   | 销毁失败 guest，保留标签       |
| 非主窗口调用       | 打开被拒绝       | 不签发 webview 授权            |
| 导航到外部 URL     | 导航被阻止       | 不离开任务文档页面             |
| 保存时文件只读     | 保存失败         | 保持未保存状态，不关闭         |
| 文档被外部移动     | 当前标签报错     | 等待用户恢复文件或更新关联     |

## 测试矩阵

### 已有自动化覆盖

- 插件自动安装、重新安装、卸载后状态更新。
- 内置插件安装不弹出文件选择器。
- Office 载荷、三个 HTML 页面和许可证进入安装目录。
- 三种格式均可从任务新建、显示内嵌 webview 并进入全屏布局。
- Office 会话加载期间没有普通 HTTP 或 HTTPS 请求。
- AI 可通过 Office MCP 读取、修改、保存并重新读取 Word、Excel 和 PPT。
- 插件卸载后文档标签和文件保留，随后可重新安装。

### 仍需补齐的验收

- 有未保存修改时，标签切换、任务切换、全屏切换、删除和卸载都能阻止错误销毁。
- 外部修改正式文件后保存，不会覆盖外部版本。
- Office 路径只通过随机 `openId` 或等价授权交换，不出现在 guest URL。
- 文件在编辑器打开期间被移动或删除时，显示可恢复错误。
- 大型 Office 文件不会在 renderer 中生成同尺寸 Base64 副本。
- guest 退出后 Chromium 进程及时回收。

## 当前实现状态

已实现：

- 插件库存、SHA-256 校验、自动安装、卸载标记和免重启重装。
- Office renderer payload、三格式 manifest、内嵌 webview、固定 preload 与独立会话。
- 任务目录中的 OOXML 创建、读取、写入、导入、UUID 登记和 Git 自动提交。
- 标签切换、新建、任务切换和应用退出所需的编辑器退出守卫接口。
- 三格式内嵌编辑器、全屏布局切换、离线加载和 Office AI 工具链。

待完成后才能视为完整交付：

- 用不透明打开令牌替代 guest URL 中的文件路径。
- 为 GenOffice 直写建立可靠的外部修改冲突保护。
- 补齐所有未保存场景的 Electron 断言。
- 验证大型文档内存和 guest 进程回收。

Office 基于 GenOffice。依赖版本及许可证见[开源软件清单](../../../OPEN_SOURCE.md)。
