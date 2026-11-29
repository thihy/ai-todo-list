import type { DrawingDrawSpec, DrawingNodeKind } from '../../packages/contracts/src/drawing-spec';

/** Branches, joins, three feedback loops and shared persistence, not disconnected chains. */
export const complexProjectGraph: DrawingDrawSpec = {
  layout: 'auto', direction: 'RIGHT',
  nodes: [
    ['request', 'ellipse', '用户请求'], ['intent', 'diamond', '意图分类'],
    ['tasks', 'rectangle', '任务领域服务\nTodoRepo'], ['docs', 'rectangle', '文档服务\nMarkdown / 附件'],
    ['approval', 'diamond', '权限是否允许'], ['stop', 'ellipse', '停止并说明原因'],
    ['sdk', 'rectangle', 'PI SDK\n执行与工具循环'], ['skills', 'rectangle', '技能注册\n按需加载'],
    ['model', 'rectangle', '模型适配器\n流式推理'], ['discover', 'rectangle', '定位当前绘图\n当前任务绘图列表'],
    ['target', 'diamond', '目标是否明确'], ['activate', 'rectangle', '激活已有画布\n读取实时 revision'],
    ['choose', 'rectangle', '用户明确选择目标'], ['mcp', 'rectangle', '绘图 MCP\n增量语义操作'],
    ['host', 'rectangle', 'DrawingCanvasHost\n命令与回执'], ['engine', 'rectangle', 'Excalidraw 引擎\n原生撤销栈'],
    ['revision', 'diamond', '场景版本匹配'], ['reread', 'rectangle', '重读实时元素\n保留用户编辑'],
    ['files', 'rectangle', '本地任务目录\n文档 / 场景 / 附件'], ['git', 'rectangle', 'Git 历史\n最佳努力提交'],
    ['durable', 'diamond', '保存是否确认'], ['failed', 'rectangle', '报告保存失败\n不重放修改'],
    ['reply', 'ellipse', '呈现实际结果'], ['metadata', 'rectangle', 'SQLite\n元数据与 storage_dir'],
    ['history', 'rectangle', '会话历史\n工具结果与状态'],
  ].map(([key, kind, text]) => ({ key: key!, kind: kind as DrawingNodeKind, text })),
  edges: [
    ['request','intent','提交'], ['intent','tasks','查询任务'], ['intent','approval','调整任务或文档'],
    ['intent','discover','绘图'], ['discover','target','真实引用'], ['target','activate','明确'],
    ['target','choose','有歧义'], ['choose','discover','重新定位'], ['activate','approval','准备修改'],
    ['approval','sdk','允许'], ['approval','stop','拒绝 / 取消'],
    ['sdk','skills','加载规则'], ['skills','model','上下文'], ['model','sdk','工具调用 / 响应'],
    ['sdk','tasks','任务变更'], ['sdk','docs','文档变更'], ['sdk','mcp','绘图工具'],
    ['tasks','metadata','事务'], ['metadata','history','实际任务结果'],
    ['docs','files','读写'], ['mcp','host','带版本命令'], ['host','engine','派发'],
    ['engine','revision','执行前校验'], ['revision','reread','冲突'], ['reread','mcp','修订请求'],
    ['revision','files','匹配后应用并保存'], ['files','git','记录版本'],
    ['files','durable','保存回执'], ['durable','failed','未保存'], ['durable','history','已确认'],
    ['history','reply','流式结果'], ['failed','reply','部分完成'], ['stop','reply','未执行'],
  ].map(([from,to,label]) => ({ from: from!, to: to!, label })),
};
