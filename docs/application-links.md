# 应用链接

设置 → 链接管理应用身份与多个参数化链接模板。添加链接 → 应用链接选择应用、模板并填写参数，保存到当前任务。网页链接和本地文件链接仍使用原入口。

应用选择采用手机桌面式网格：上方最近 / 固定，下方全部应用，最多四列；图标与名称居中。固定按钮在悬停或键盘聚焦时可操作；方向键移动应用焦点，Enter 选择。成功保存实例后更新最近使用。

## 配置与存储

应用链接配置保存在配置文件 `config.json` 的 `linkApplications` 字段里（v34 起；此前是 SQLite 的 `link_applications` 表）。应用与模板定义各带独立 ID 和版本，模板实际定义变化时版本递增；`pinned` 与 `lastUsedAt` 保存置顶与最近使用偏好。配置文件随数据备份一起带走。

旧库的 `link_applications` 表在 v34 迁移里导出为 `migration-backups/link-applications-v34.json` 并删表，启动时把归档内容并入配置文件后删除归档。

`todo_links.app_link_json` 可空，为应用链接保存应用身份、图标、原模板定义与版本、原参数。`url` 保存已渲染的最终链接。旧网页 / 本地链接读写兼容。主进程根据实际配置重新生成 URL；不接受 renderer 伪造的生成结果。

删除 / 停用配置只阻止新建，不移除已有实例。编辑旧实例默认使用原始快照；更换模板需要明确选择并重新填写参数。只在用户点击打开或测试时调用系统协议处理程序。

## 创建、导入与发现

“新增应用”包含从模板创建和手动创建。预置 Obsidian 与 Visual Studio Code 的连接规则来自官方协议文档：
- https://obsidian.md/help/uri
- https://code.visualstudio.com/docs/configure/command-line

导入 / 导出 JSON 格式为 `{ "format": "ai-todo-links", "version": 1, "applications": [...] }`。导入前校验整包和预览，确认后原子保存，生成独立 ID，不覆盖已有配置。文件大小上限 2 MB。

Windows 发现扫描 HKCR 中声明 `URL Protocol` 的顶层键，读取系统关联名称并匹配本地预置。不会执行注册命令或自动打开协议，也不会从注册项推导未知链接路径。无匹配模板的候选进入手动配置。非 Windows 平台仍可手动配置和导入。

## AI 工具与内置 Skill（2026-11-07）

AI 与设置界面使用相同的 `LinkAppStore` / `LinkStore`，保存后广播内容变更。现有任务和配置的 ID 必须来自真实查询；给任务添加链接不会创建替代待办。

| 工具 | 能力 |
| --- | --- |
| `appLink_list` / `appLink_presets` | 读取实际配置和内置应用模板及来源 |
| `appLink_discover` | 只读扫描本机注册协议，返回已有配置和匹配预置的 ID |
| `appLink_inspectProtocol` | 只读查看某个协议的注册入口与图标位置，用于定位本机文档或协议定义；不执行返回的命令 |
| `appLink_installPreset` | 安装预置；同协议已有配置时原样返回，不覆盖用户修改 |
| `appLink_save` / `appLink_remove` | 校验并保存完整配置、删除配置；已有链接快照保留 |
| `appLink_preview` | 按已有模板校验参数并生成 URL，不保存也不打开 |
| `appLink_linkList` / `appLink_linkAdd` | 查询或新增真实待办的应用链接；同任务同 URL 去重 |
| `appLink_linkUpdate` / `appLink_linkRemove` | 修改原快照参数、移除单个连接 |
| `appLink_open` | 用户明确要求时打开已保存实例 |

只读发现、预览使用自动权限层；配置变更和打开行为进入既有审批层，Auto 根据用户意图审核。只读会话禁止配置变更及外部打开。扫描支持取消和超时，协议入口及网页/本机资料均按不可信参考数据处理。

内置 `resources/ai/skills/application-connections/SKILL.md` 由现有 SDK 技能目录自动发现，随 `resources/ai` 打包。它描述“查看已有 → 发现 → 检查注册入口 → 依据真实资料配置 → 回读”的流程，引用的 13 个 appLink 工具均已注册。未知协议优先用已有权限读取本机帮助、manifest 和协议定义，或使用用户提供的复制链接；如会话具有可用的联网工具，可读取官方资料。Skill 不假设存在网页搜索工具，也不绕过现有网络策略。

当前提供 6 个应用、12 个链接模板：Obsidian、Visual Studio Code、Outlook、WorkBuddy、Slack、Telegram。原生协议模板外，也支持固定 HTTPS 主机的官方中转入口；主机不能由参数生成，也不能含用户名密码或自定义端口。

- Outlook 的网页写信入口依据 [Microsoft Edge 协议处理程序文档](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-policies/RegisteredProtocolHandlers)，不承诺所有 Windows 客户端路由一致；预填收件人不发送邮件。
- WorkBuddy 分享入口依据 [官方 PC 分享文档](https://open.workbuddy.cn/docs/third-party-app)，要求已审核应用、客户端 5.8+ 及真实服务端签名包。预置只渲染已提供的签名参数，不管理私钥、不伪造签名，也不自动提交任务。短期链接不能长期复用。
- Slack 和 Telegram 的来源分别为 [Slack Deep Linking](https://docs.slack.dev/interactivity/deep-linking/) 与 [Telegram Deep links](https://core.telegram.org/api/links)。

验证：类型检查、生产构建和 OpenSpec 校验通过。全量单元测试 960 项通过、4 项跳过；新增协议详情及 HTTPS 打开检查后的相关测试也通过。真实 Electron 中以本地模型夹具驱动 SDK，验证了技能发现/读取、本机扫描与协议详情、配置 Outlook、预览、保存、设置页和任务详情回读，以及只读模式拒绝安装。连同既有应用管理/技能界面测试共 4 项 E2E 通过。测试没有启动外部应用，也没有声称验证 WorkBuddy 服务端签名和第三方登录。

## 模板参数与图标

模板使用 `{parameterKey}`，键与参数定义严格对应。类型为文本、数字、路径；每个参数支持显示名称、必填和默认值。文本按 `encodeURIComponent` 编码，路径保留分隔符，其余内容编码。协议入口必须固定。不运行表达式或脚本。

图标支持现有 SVG 集合和最大 24 KB 的静态 SVG 导入。主进程拒绝脚本、事件、样式、外链和不支持的标签，渲染端再次清洗。

图标选择还支持“从本机应用提取”和“选择程序文件提取”。前者按已填写的协议使用系统关联信息读取图标；后者通过原生文件框选择 EXE、DLL、ICO 或快捷方式，再读取文件图标，不启动程序。图标转换为 64×64 嵌入 PNG，验证 PNG 标识、尺寸和大小后保存在原 icon 字段；配置导入导出和链接快照可继续携带它。提取失败或取消选择不更换原图标。通用 SVG 和导入 SVG 入口仍保留，按钮按可用宽度换行。

“固定”空态有“添加应用”按钮，标题右侧始终提供管理入口。可搜索的选择框支持固定和取消固定；偏好即时保存，不新建应用或链接。应用图标右上角原旗帜已改为图钉，悬停说明其固定功能。

本机图标与固定入口验证：23 项相关单元测试、4 项真实 Electron 联调通过；联调包含真实 EXE 与系统协议图标读取、PNG 渲染及保存回读、取消文件选择保留图标、固定选择框和取消固定。类型检查与生产构建通过。

应用编辑器的默认选择已改为八种带中文名称的应用类别：通用应用、AI 助手、笔记、邮件、日历、沟通、浏览器和开发工具。模板编辑器仍保留功能图标。Outlook、WorkBuddy、Slack、Telegram 的预置应用图标分别使用邮件、AI 助手和沟通类别。

2026-11-07 实机反馈中的 `Channel not declared: appLink.extractIcon` 来自更新前已启动的旧主进程；源码、构建产物和新进程均已声明该通道。已完整重启原进程，并在用户实际安装的 WorkBuddy 上验证提取成功。Windows Shell 对该应用返回通用图标，因此 Windows EXE/DLL/ICO 提取优先使用 System.Drawing 读取程序图标资源，再退回 Shell 关联图标；它不执行目标程序。最终实机返回正确的绿色 WorkBuddy 图标（嵌入 PNG 为 10062 字符）。图标提取遇到旧后台时改为明确提示重启。应用类别修订后的 23 项相关单元测试与 3 项 Electron 联调通过，程序资源提取的补充实机测试也通过；当前 WorkBuddy 编辑器展示已提取图标的未保存预览。

## 验证记录（2026-11-06）

- `pnpm typecheck`、`pnpm build` 通过。
- 全量单元测试：129 个文件通过、1 个跳过；952 项通过、4 项跳过。
- `pnpm exec playwright test tests/e2e/app-links.spec.ts tests/e2e/approved-ux-layout.spec.ts`：4 项通过。
- `openspec validate app-deeplink-connections --json` 通过。

Electron 测试覆盖从预置创建、模板校验错误、参数草稿返回保留、固定应用、创建实例、删除配置后编辑原实例、明确更换模板、导入导出、编辑应用、复制与停用模板、真实本机协议发现，以及窄窗口溢出和底栏可见性。外部应用打开由 IPC 单元测试验证处理程序检查和调用；没有自动启动本机外部应用。

视觉核对使用实际 Electron 截图，共 13 个场景。应用选择弹窗实测宽 492 px，网格四列，图标 52 px，图标与文字中心偏差 0 px。编辑器、参数页和设置页同时检查窄窗口；弹窗按钮保持可见，内容区域独立滚动。截图数据为实际应用，应用名称和文案与设计示例不同，因此这些尺寸和人工核对结果不能等同于已经量化证明“95% 逐像素相似度”。

可运行上述 E2E 重新生成截图，默认输出 `artifacts/app-links-visuals`；使用 `APP_LINK_VISUAL_DIR` 可指定输出目录。`geometry.json` 保存自动测得的关键几何尺寸。

### 同内容视觉对照（未达最终验收）

`tests/e2e/app-links-visual.spec.ts` 使用原稿中的知识库、笔记和设计客户端示例，实际运行生产界面并截图。原稿 SVG 未修改，在 1 倍像素密度渲染；与 Electron 截图按相同坐标比较，不缩放、不自动平移对齐。`artifacts/measure-deeplink-fidelity.cjs`、`.py` 输出对照、差异图及 JSON 指标。

当前应用选择内容区 SSIM 为 0.932543，最近 / 固定区为 0.949018，全部应用区为 0.921700，底部操作区为 0.683482。SSIM 是图像结构相似指标，不是严格逐像素相同百分比。内容区原始像素容差匹配比例为 0.950291，但文字和图标前景匹配比例仅 0.094286，因此不能用包含大量空白的匹配比例宣称已达 95%。标题文案、激活态、文字基线和底部按钮的尺寸位置仍有差异。用户已要求阶段成果先确认，当前保留该阶段界面等待反馈，视觉验收任务保持未完成。

以上保留当时的阶段测量记录。后续已继续修正间距与按钮位置，用户确认“可以了”，并将工作转到 AI 工具、探索 Skill 与常用应用预置。
