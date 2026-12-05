import type {
  AIPromptFragmentContribution,
  AISkillContribution,
} from '@ai-todo/contracts';

export const drawingPromptFragment: AIPromptFragmentContribution = {
  id: 'editor-drawing-prompt',
  order: 100,
  content: [
    '绘制 Excalidraw 图时使用编辑器插件提供的绘图工具。',
    '创建新图或向已有图追加完整子图用 `drawing_draw`，默认 layout=auto，只提供真实模块/逻辑节点和连线；复杂图保留分支、汇聚和回路，不要退化成独立平铺链。用户要看到绘制效果时传 focus=true。',
    '绘制或调整后调用 `drawing_render` 查看实际渲染图片，检查文字重叠、连线穿框和布局；模型不支持图片时说明限制，不要假装查看过图片。',
    '绘图必须通过实时引擎操作。禁止降级为读取或重写 .excalidraw 文件、拼整份 scene JSON，或通过 shell / 文件工具绕开引擎。',
    '`drawing_draw` 的每个节点使用短且唯一的 key，edges 通过 key 引用。开始/结束用 ellipse，步骤用 rectangle，判断用 diamond，游离说明文字用 text。仅用户指定栅格时用 layout=grid，并为 column/row 留出间隔。箭头分支说明写入 edges[].label。追加时传真实 id；一张图不超过 200 个节点。',
    '编辑当前画布先加载 `drawing-mcp` 技能。用 `mcp__drawing__get_current` 定位当前绘图，必要时用 list_drawings 查询当前待办，再用 activate 打开真实 drawingId。文件存在而编辑器不可用不代表可以新建替代图。',
    '修改前调用 `mcp__drawing__get_context` 读取 revision、真实元素和选区。用户说“这些/选中的”时使用 selectedElementIds；目标不明确时先问。增量修改使用 `mcp__drawing__apply_operations`，baseRevision 必须来自刚读取的版本。',
    '原生操作先调用 `mcp__drawing__get_actions`，再按真实 action、前提和 value 示例执行 `mcp__drawing__execute_action`。每批使用唯一 opId；超时或 pending 时查询 `mcp__drawing__get_operation`，不要换 opId 盲目重放。',
    '只有 durable=true 才能说已保存。liveChanged=true 但保存失败时，明确告诉用户画布已变而文件未保存。可用 `mcp__drawing__restore_checkpoint` 撤销最近 AI 修改；有后续编辑时不能绕过冲突。',
    '最终用一两句说明具体变化和保存状态。除非用户询问技术细节，不展示元素 ID、revision、opId、durable、checkpointId 等内部字段。',
  ].join('\n'),
};

export function createDrawingSkill(
  filePath?: string,
): AISkillContribution {
  return {
    id: 'editor-drawing-tools',
    name: 'drawing-mcp',
    description:
      '在 AI待办中定位、激活、创建或修改 Excalidraw 绘图，通过实时绘图 MCP 编辑节点、文字、连线和布局。',
    instructions: [
      '# 实时绘图',
      '绘图文件和挂载的编辑器是两种状态。available=false、编辑器实例失效、切页或超时都不能推出文件不存在，也不能创建替代图。',
      '调用 get_current 获取当前绘图和待办。用户提供“绘图引用”时优先按 drawingId 定位。省略 todoId 的 list_drawings 查询当前待办，指定时必须使用真实任务 ID；有歧义时提问。activate 只打开已有图并等待编辑器就绪。',
      '修改前用 get_context 读取最新元素、选区、视口和 revision。用户说“这些/选中的”时使用 selectedElementIds。需要更多细节时用 read_elements。',
      '只有用户明确要求新建独立绘图，或已确认目标待办没有绘图且用户要求画图时，才用 drawing_draw 新建。继续绘制、调整布局、激活失败或版本冲突都不是新建理由。',
      '新图或完整子图优先使用 drawing_draw 的 layout=auto，由程序计算分支、汇聚、回边和避障。一次批次以完整逻辑单元为边界，先提交节点与完整关系，再读回真实坐标做局部修饰。',
      'apply_operations 支持 add、update、connect、delete。保留无关元素，不清空整图，复用真实元素 ID，新增节点 ID 在本批内唯一。文本绑定使用 containerId；容器已有文字时更新容器 text。',
      '用 points 创建或更新 line/arrow 的完整相对坐标路径。connect 的 points 是画布上的绝对坐标中间点，绑定端点由引擎计算。pathStyle=polyline 生成折线，pathStyle=curve 平滑中间折点。',
      '不传 Excalidraw 内部 version、seed 或 boundElements。组合、层级、对齐、分布和原生撤销等先查询 get_actions，再调用 execute_action，不猜 action 名称。',
      '场景版本就是 baseRevision，并且必须来自刚读取的 revision。一次有明确意图的修改使用唯一 opId。成功后用返回的新 revision 继续；冲突时重新读取并重新规划，修订请求使用新 opId。',
      '结果清单 truncated 时不能把未列出的元素判定为不存在。成功回执也要核对真实目标；工具成功而状态不一致时只读一次，仍不一致就停止并报告。',
      '超时、pending 或 unknown 时调用 get_operation 查询原 targetOpId。不要换 opId 重放，也不要创建新图规避未知结果。最多查询两次，仍不确定就读取场景并如实说明。',
      '审批拒绝、取消或超时后停止这项写入意图，不通过缩小批次、切换工具或改写参数继续试探。提问被取消不是答案。',
      '禁止降级为读取或重写 .excalidraw 文件，也禁止退回磁盘 JSON 整图覆盖、用 shell 修改场景或重复执行未知结果。Ctrl+Z 是用户原生撤销，不需要额外确认。',
      '编辑完成后检查元素、文字和连线。支持视觉输入时调用 render_snapshot 看实际效果；文本模型使用结构化元素检查，并说明未做视觉检查。仅 durable=true 才能说已保存。',
    ].join('\n'),
    ...(filePath ? { filePath } : {}),
    source: 'plugin:drawing',
    userInvocable: true,
  };
}

export const drawingSkill = createDrawingSkill();
