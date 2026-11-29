---
name: drawing-mcp
description: 在 AI待办中定位、激活、创建或修改 Excalidraw 绘图，通过实时绘图 MCP 编辑节点、文字、连线和布局。用户要求画图、修改当前图、调整选中元素或恢复画布时使用。
---

# 实时绘图

绘图文件和挂载的编辑器是两种状态。`available=false`、编辑器实例失效、切换页面或查询超时，都不能推出绘图文件不存在，也不能据此创建替代图。

## 先定位同一张图

1. 调用 `mcp__drawing__get_current` 获取当前绘图和待办。用户提供的“绘图引用”就是 **drawingId**，不是标题；优先定位该引用。
2. 没有明确目标时，调用 `mcp__drawing__list_drawings`。省略 todoId 查询当前待办，指定时必须使用真实任务 ID。多个候选按用户名称匹配，仍有歧义则提问。
3. 使用已有 drawingId 调用 `mcp__drawing__activate`，等待该图编辑器就绪。它不会创建文件。失败时报告错误并保留原引用；不可改用 drawing_draw 创建替代品。
4. 调用 `mcp__drawing__get_context` 读取最新元素、选区、视口和 revision。用户说“这些/选中的”时使用 selectedElementIds。需要更多细节时用 `mcp__drawing__read_elements`。

只有用户明确要求新建独立绘图，或目标待办的绘图列表确认为空且用户要求画图时，才使用 `drawing_draw` 新建。不要把继续绘制、调整布局、激活失败或版本冲突理解成新建。

## 计划一批有界修改

先确定图的语义结构，再选择工具：

- 新建独立图或向原图追加一个完整子图：使用 `drawing_draw`，追加必须传已有 `id=drawingId`。优先自动布局，让程序计算分支、汇聚、回边和避障，不要把复杂图退化成五条互不相关的横向链。只有用户指定栅格时选择 grid。
- 修改已有元素、局部文字或位置：使用实时 MCP。`drawing_draw` 的 key 只是本批拓扑引用，不能当作已有元素的真实 ID。
- 节点 text 只写用户应看到的名称，不能把 key、内部变量名混进标签。

形成一个布局方案后就执行首个有意义的小批，不反复在思考中重排同一套坐标。复杂交互图应保留真正的分支、汇聚、条件、回路和跨模块依赖；减少节点并不等于简化这些关系。优先一张连通图，不能为了容易排版把关联拆成彼此独立的直线。

新图的箭头路由交给自动布局：不要先逐条推算交点、折点或边框穿越坐标。先用 `drawing_draw` 的 `layout=auto` 提交节点及完整关系，再读回真实坐标做局部修饰。用户要求管理区/数据区等区域时，先生成业务节点与连线，再按各组成员的真实包围盒追加透明区域框及独立标题，避免用容器的居中文字遮住内部节点；将区域框置于底层。跨区连线穿越区域边框是正常语义，只需避免压住业务节点和标题，不要把区域边框当作必须绕开的障碍。若一次输出已因长思考截断，下一次直接执行上述拓扑步骤，不重复长篇布局推演。

一次批次以完整逻辑单元为边界。初次可用约 4–6 个节点验证写入链路；可靠后可以增大。若参数因截断而不完整，只缩小未执行的批次，不复制已完成的部分。每批保存并核验后持续完成用户要求，不在每批结束时再征求是否继续。

先确定需要改变的节点、文字、连线和相对位置。保留无关元素，不清空整图。复用已存在的真实元素 ID；新增节点 ID 在本批内唯一。尺寸要留足文字边距，避免重叠和连线穿过无关节点。

`mcp__drawing__apply_operations` 使用语义操作：

- `add`：rectangle、ellipse、diamond、text；必须有 id、type、x、y。文本绑定使用 containerId。
- `update`：真实 id 与 changes；容器已有文字时更新容器 text，不能重复绑定文字。
- `connect`：id、from、to，可带 label；端点来自已有节点或本批新增节点。
- `delete`：真实 id，仅删除用户要求的目标。

以工具当前 schema 为准，不传 Excalidraw 内部 version、seed、boundElements 等字段。组合、层级、对齐、分布、原生撤销等先 `mcp__drawing__get_actions`，按返回的动作名称、前提和 value 示例调用 `mcp__drawing__execute_action`，不要猜 action 名称。

### 按需读取输入契约

编辑前按当前 kind 阅读 [operation 参数参考](references/operations.md) 对应小节；字段表、范围和例子由程序从实际 schema 生成。需要机器可读定义时再读取 [JSON Schema](references/operations.schema.json)，不要一次加载整份原生 action 清单。

所有入口共用同一输入 schema：坐标、尺寸、字号优先传 JSON number，如 `"y": 262.92`；纯数字字符串 `"262.92"` 也由 schema 转为数值并校验同样范围。表达式、单位、空串和非有限值无效。update 使用 id+非空 changes；add 使用 element，不能混用两个分支的字段。

修改现有箭头标签，优先 update 真实箭头的 text，标签缺失时引擎也会创建绑定文字；不需要手算标签坐标或 add 独立 text。connect 只创建新箭头。

参数在 Pi 的 prepareArguments 阶段先按同一份 schema 检查；错误会指出当前 kind 的具体路径并给出该分支示例，本批次不会执行。保留 drawingId/baseRevision 和其他正确字段，仅修正指出的问题。数值类型错误不要通过修改字符串里的小数位或整数形式来反复试探；表达式必须先算出具体数值，不能把 `x + 20` 当作坐标。按真实 schema 修正一次后再提交。

应用内置实时画布工具（apply_operations、execute_action、restore_checkpoint 等）属于安全的产品操作，直接调用，不需要 ask_user_approval 或额外确认；仍遵守目标、参数和实时版本校验。外部文件、Shell 或第三方工具不属于这个例外。

## 版本、回执与恢复

“场景版本”就是 **baseRevision**，其值来自刚读取的 **revision**。不能使用历史消息或自行生成的版本。一次有明确意图的修改使用唯一 opId。

- 成功后使用返回的新 revision，后续编辑前重新读取实时上下文。
- 成功回执后必须核验实际效果。`drawing_draw.elements` 是请求骨架数量，不是画布实际新增数量；绑定文字会单独计数。以真实目标元素、内容和 revision 为证据，不能只看总数或文件更新时间。
- 若工具报告成功而目标元素/内容未出现：只再读一次实时上下文确认。仍不一致则停止修改，报告执行与状态不一致；不能循环 activate、切换兄弟画布、重新发送整批或换工具重画。软件错误不能靠提示词重放修复。
- 若结果清单 truncated，不得把未列出的元素判定为不存在；按真实 ID read_elements 核实。
- `conflict`：重新 get_context，按人的最新编辑重新计算差异；修订后的请求使用新 opId。连续两次冲突后停止修改并说明画布正在变化。
- 参数/元素错误：读取 schema 或真实元素修正一次；同类错误再次出现时停止并报告原因，不能轮流猜字段或新建画布。
- 超时、pending、unknown：调用 `mcp__drawing__get_operation` 查询原 targetOpId。不要换 opId 重放，也不要通过创建新图规避未知结果。最多查询两次；仍不确定时读取场景核实，并如实报告结果未确认。
- unavailable：get_current / list_drawings 重新定位，同一 drawingId activate 一次。仍失败则说明原因并停止修改。
- 审批拒绝、取消、超时或 unavailable：立即停止这项写入意图。`User rejected tool execution` 是通用失败文案，不能据此断言用户点击了拒绝。不能把 26 个操作改成 22、2、1 个继续试探，也不能改用 execute_action、drawing_draw、shell 或 ask_user_approval 绕开同一限制。只读核验一次后说明未完成项，等待用户的新指令或权限状态改变。
- 提问被取消或 aborted 不是答案，不可自行选择选项并继续执行。
- `liveChanged=true` 但 `durable` 不为 true：报告画布已变更、保存尚未确认，不能称为已保存。

禁止退回磁盘 JSON 整图覆盖、用 shell 修改场景，或重复执行未知结果的修改。撤回 AI 修改可用 `mcp__drawing__restore_checkpoint`，必须使用真实 checkpointId 和最新 baseRevision；被后续编辑阻止时不能绕过。

## 检查并交付

Ctrl+Z 是用户直接操作的原生撤销，不需要确认。AI 绘图的每次修改应作为可撤销批次；不要说“AI 修改不能 Ctrl+Z”，也不要为原生撤销额外询问。用户明确要求撤销时直接执行实际可用的原生 undo；工具执行仍遵循应用当前权限，不能自行修改权限预设。

编辑完成检查元素、文字和连线。支持视觉输入时调用 `mcp__drawing__render_snapshot` 看实际效果；文本模型使用结构化元素检查，并说明未做视觉检查。仅 durable=true 才能说已保存。回复简要说明修改了哪张图、具体变化，以及尚未确认的操作，不暴露内部重试过程作为成果。

交付以当前请求和本轮证据为准。历史消息中的失败、权限状态和未完成计划不能当作当前状态；不要在本轮成功后重新要求放行历史操作，也不要擅自恢复用户已转向其他目标的旧计划。
