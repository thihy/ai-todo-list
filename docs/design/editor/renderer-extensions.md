# 文档编辑器渲染扩展

## Desktop 怎么拿到插件的 React 组件

Desktop 在运行时进行两次查找。先用文档类型找到编辑器声明，再用声明中的插件 ID 找到已安装模块的 URL。模块通过动态 import 返回 React 组件，Desktop 将组件放回以文档类型为键的注册表。打开 Word 时，DocumentsView 最终读取的是 documentEditors.docx.Editor。

| 键 | Word 的值 | 用途 |
| --- | --- | --- |
| documentKinds | docx | 文档宿主用它选择编辑器 |
| id | office-docx | 标识 Word 的编辑器声明，与 Excel、PPT 各自的声明区分 |
| payloadId | office | 查插件安装状态、JS 入口和 CSS，三个格式共享同一模块 |
| editorLazyLoadKey | office/editor-docx | 声明中的加载标识，生产加载器实际用 payloadId 查模块 URL |

这两次查找让三种格式各自出现在新建菜单中，同时只加载一次 Office 模块。类型声明也能独立于模块存在，因此插件未安装时，已有 Word 文件依然能显示安装入口。

## 从构建到打开 Word

~~~mermaid
flowchart TD
    M["Office manifest：docx / xlsx / pptx"] --> R["插件包 manifest.json"]
    P["Office payload：React 组件和样式"] --> B["Vite 构建及插件打包"]
    B --> I["主进程提供已安装插件的 JS / CSS URL"]
    I --> L["渲染器加载 CSS 并动态 import JS"]
    R --> I["composeEditorRegistry"]
    L --> C
    C --> D["DocumentsView 按 docx 渲染 Editor"]
    D --> W["Office 组件通过 IPC 获取并挂载 webview"]
~~~

1. **发布插件声明。** 各插件声明文档类型、扩展名、显示名称和新建默认标题。打包脚本把这份声明连同插件管理用的名称、简介和图标写入插件包内的 manifest.json。随应用发布的资产清单保存元数据摘要。 [Office manifest](../../../packages/plugin-editor-office/src/renderer/manifest.ts) · [插件打包脚本](../../../scripts/stage-plugin-packages.mjs)
2. **构建模块。** Electron Vite 读取插件 package.json 的 todoPackage.plugin.renderer，把 payload.tsx 编译为独立的插件 renderer 入口。打包脚本收集入口的 JS、依赖、CSS 和 Word、Excel、PPT 的嵌入页面，生成可安装的插件包。 [Vite 配置](../../../electron.vite.config.ts) · [插件打包脚本](../../../scripts/stage-plugin-packages.mjs)
3. **运行时发现。** 主进程读取随发行版提供的各插件 manifest，校验摘要后形成可安装目录。已安装插件从本地安装目录读取声明。插件状态通过 IPC 同时提供目录和可用模块入口，所以设置页和已有文档可以显示未安装插件，自然也可以在卸载后显示重装入口。
4. **把安装状态转换成组件。** useDocumentPluginRuntime 读取主进程返回的插件状态，从启用的声明中收集 payloadId 并去重。生产加载器先加载 CSS，再用安装状态里的入口 URL 执行动态 import，读取模块导出的 documentPlugin。模块按 payloadId 和 generation 缓存。安装状态变化时，运行时重新组合注册表，卸载的插件会清理缓存和样式。 [插件运行时](../../../packages/desktop/app/renderer/contributions/document-plugin-runtime.ts) · [生产加载器](../../../packages/desktop/app/renderer/contributions/document-plugin-loader.ts)
5. **按文档类型渲染。** composeEditorRegistry 把声明的标签和创建选项与模块导出的 Editor、beforeExit 等合到同一条记录。打开 Word 标签时，DocumentsView 用文件列表返回的 kind 查到 docx 的记录，并渲染其中的 Editor。安装未完成、模块加载中和加载失败分别有对应界面。 [注册表组装](../../../packages/desktop/app/renderer/contributions/pane-adapters.tsx) · [文档宿主](../../../packages/documents/src/renderer/components/DocumentsView.tsx)
6. **启动嵌入编辑器。** Office React 组件接收 todoId 和 fileName，调用 document.openOffice。主进程校验插件可用性并解析任务文件路径，然后返回嵌入页面的 src 和 partition。组件据此创建 Electron webview。React 组件负责嵌入和显示状态，实际文档编辑发生在 webview 内。 [Office 组件](../../../packages/plugin-editor-office/src/renderer/payload.tsx) · [IPC 处理](../../../packages/desktop/app/main/ipc/document-handlers.ts)

## Cordis 在哪一层

DSH 的客户端插件在 Cordis 上通过 ctx.slots.register 注册组件。调用方根据 slot 名和 key 找到组件，例如 main slot 用面板 ID 找到对应的主面板。这里沿用的是“注册方声明组件，消费方按键选择”的机制。

目前待办应用的 Cordis 上下文在主进程。DocumentEditorBackendRegistry 作为 Cordis 服务管理文档类型、可用性和版本编解码等后端能力。React 组件的解析发生在 Electron 渲染进程，由 manifest、安装状态 IPC 和动态 import 共同完成。两侧通过文档类型及安装状态配合，组件函数始终留在渲染进程。PR 使用现有 React 注册表实现了客户端按键选择，渲染进程的 Cordis slots 服务仍属于后续架构决策。 [后端注册表](../../../packages/documents/src/document-editor-registry.ts) · [渲染贡献组合](../../../packages/app-ui/src/contributions.ts)

插件身份是整体能力包，不是单个文档编辑器。同一个 Cordis 插件可以按生命周期注册 AI 工具、MCP、Skill、编辑器后端或其他宿主能力；宿主通过通用 contribution 服务消费，不按插件来源写特例。独立的 `@ai-todo/plugin-management` 包只管理插件包的发现、安装状态、校验和文件定位，不能成为 AI、应用链接等能力的运行时来源。应用链接增强同样应通过对应 capability service 注册，并在插件停用时注销。

## 编辑器与宿主的生命周期协议

| 插件能力 | 宿主行为 | Office 的用法 |
| --- | --- | --- |
| Editor | 把选中文档交给插件组件 | 组件启动对应 Office webview |
| managesContent | 直接渲染插件组件，由它取得文档内容 | 避免把二进制文件交给通用文本读取逻辑 |
| fullscreenMode | 使用宿主提供的工作区全屏布局 | 展开 Office 工作区，退出后复用当前组件 |
| beforeExit | 在文档切换、路由切换等受保护的操作前等待结果 | 调用 document.closeOffice，请主进程处理关闭确认 |

DocumentsView 在存在 beforeExit 时注册当前编辑器的守卫，并在切换文档或卸载时注销。应用外层的路由处理和文档内部的切换使用同一个守卫入口。守卫返回 false 或处理失败时，当前受保护的切换会取消。这个协议让宿主保留导航控制权，同时让插件决定当前编辑会话能否关闭。 [编辑器类型](../../../packages/app-ui/src/document-editor.ts) · [导航守卫](../../../packages/app-ui/src/document-editor-navigation.ts) · [应用路由](../../../packages/desktop/app/renderer/App.tsx)

## 新增一种编辑器需要接哪几层

1. 在插件里提供 manifest 和 documentPlugin 导出，声明支持的文档类型，并实现 Editor。按需要声明内容管理、全屏和离开行为。
2. 在插件 package.json 的 `todoPackage.plugin` 字段指定声明导出、显示信息和 renderer 入口，文档能力放在 `plugin.document`。发行时构建脚本会收集该包，运行时从发行目录发现它。需要在开发模式加载时，将插件入口加入开发加载器的映射。
3. 插件专属 skill 放在包根目录的 `skills/<skill-name>/SKILL.md`。构建脚本会自动打包该目录；插件安装并启用后，由该插件自己的 Cordis 实例通过 `AICapabilityPack.skills` 注册，卸载或停用插件时随能力包一起注销。`@ai-todo/plugin-management` 只负责解析插件包中的文件路径，AI runtime 不直接读取插件安装目录。
4. 如果格式需要自己的文件识别、创建或版本处理，在主进程接入文档后端注册机制。后端通过文件扩展名识别 kind，渲染端通过同一 kind 找组件。
5. 通过新建菜单、打开已有文件、卸载后的安装提示以及重装流程验证接入。有未保存内容时，验证取消关闭后仍可继续编辑。

在这个边界内，增加格式主要修改插件自身和发布组合。DocumentsView 沿用注册表查找逻辑，无需为每种新格式添加渲染分支。
