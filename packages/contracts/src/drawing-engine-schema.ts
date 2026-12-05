import { z } from 'zod';

export const drawingEngineId = z.string().min(1).max(4096);
const opId = z.string().min(1).max(128);
const numericText = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const numberInput = (number: z.ZodNumber) => z.union([
  number,
  z.string().regex(numericText, '必须为纯数字文本，不能包含表达式或单位').transform(Number).pipe(number),
]).describe('优先 JSON number，如 262.92。兼容纯数字字符串 "262.92"，在本 schema 内转为数值，再按相同范围校验；不接受表达式、单位、空串或非有限值。');
const coordinate = numberInput(z.number().finite().min(-1_000_000).max(1_000_000));
const point = z.tuple([coordinate, coordinate]);
const pathStyle = z.enum(['polyline', 'curve']).describe('polyline 使用直线段，curve 将中间折点渲染为平滑曲线。');
const changeFields = {
  points: z.array(point).min(2).max(128).optional().describe('仅 line/arrow。相对于元素 x/y 的完整路径点，绑定端点由引擎重算。'),
  pathStyle: pathStyle.optional(),
  x: coordinate.optional(), y: coordinate.optional(),
  width: numberInput(z.number().positive().max(100_000)).optional(), height: numberInput(z.number().positive().max(100_000)).optional(),
  text: z.string().max(10_000).optional(), fontSize: numberInput(z.number().min(8).max(256)).optional(),
  textAlign: z.enum(['left', 'center', 'right']).optional(), verticalAlign: z.enum(['top', 'middle', 'bottom']).optional(),
  strokeColor: z.string().min(1).max(64).optional(), backgroundColor: z.string().min(1).max(64).optional(),
  strokeWidth: numberInput(z.number().min(0.1).max(20)).optional(), opacity: numberInput(z.number().min(0).max(100)).optional(),
  roughness: numberInput(z.number().min(0).max(3)).optional(),
  fillStyle: z.enum(['hachure', 'cross-hatch', 'solid', 'zigzag']).optional(),
  strokeStyle: z.enum(['solid', 'dashed', 'dotted']).optional(),
};
export const drawingOperationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('add'), element: z.object({ ...changeFields, id: opId, type: z.enum(['rectangle', 'ellipse', 'diamond', 'text', 'line', 'arrow']), x: coordinate, y: coordinate, containerId: opId.optional() }).strict() }).strict().describe('新增：必填 kind=add 与 element；element 必填 id/type/x/y。line 和 arrow 另需 points。'),
  z.object({ kind: z.literal('update'), id: opId, changes: z.object(changeFields).strict().refine(value => Object.keys(value).length > 0, '修改不能为空').describe('至少填写一个允许的修改字段，不能是空对象。') }).strict().describe('修改：必填 kind=update、真实 id、非空 changes；没有 element 字段。'),
  z.object({ kind: z.literal('connect'), id: opId, from: opId, to: opId, label: z.string().max(10_000).optional(), strokeColor: z.string().min(1).max(64).optional(), points: z.array(point).min(1).max(126).optional().describe('画布绝对坐标中的中间路径点，不含绑定起点和终点。'), pathStyle: pathStyle.optional() }).strict(),
  z.object({ kind: z.literal('delete'), id: opId }).strict(),
]);
export const drawingApplyFields = { drawingId: drawingEngineId, opId, baseRevision: opId, operations: z.array(drawingOperationSchema).min(1).max(100) };
export const DRAWING_OPERATION_EXAMPLES = {
  add: { kind: 'add', element: { id: 'new-label', type: 'text', x: 120, y: 262.92, text: '补充说明' } },
  update: { kind: 'update', id: 'existing-node', changes: { text: '新文字', x: 120, y: 262.92 } },
  connect: { kind: 'connect', id: 'new-edge', from: 'existing-node', to: 'other-node', label: '数据流', points: [[200, 80], [380, 80]], pathStyle: 'curve' },
  delete: { kind: 'delete', id: 'obsolete-element' },
} as const;
export const DRAWING_APPLY_DESCRIPTION = '对实时画布增量编辑，安全的内置操作，无需额外审批。operations 每批 1–100 条，只支持 add/update/connect/delete，按 kind 分支填写，不混用 element 与 changes。坐标、尺寸、字号优先 JSON number；本工具同一输入 schema 也兼容纯数字字符串，在执行前转为数值并校验相同范围，不接受表达式、单位或非有限值。drawingId 是真实绘图引用，baseRevision 来自最新 get_context/read_elements；opId 唯一，超时查询原 opId，不盲目重放。绑定文字的 containerId 仅用于新增 text；已有容器文字用 update 容器 text。组合、对齐、层级等先 get_actions 再 execute_action。整批校验，冲突不应用，保留无关元素；durable=true 才表示已保存。四种操作示例：' + JSON.stringify(Object.values(DRAWING_OPERATION_EXAMPLES));
export const drawingRestoreFields = { drawingId: drawingEngineId, opId, baseRevision: opId, checkpointId: opId };
export const drawingOutcomeFields = { drawingId: drawingEngineId, opId, targetOpId: opId };
export const drawingNativeActionFields = { drawingId: drawingEngineId, opId, baseRevision: opId,
  action: z.string().min(1).max(128), elementIds: z.array(opId).max(2000).optional(), value: z.unknown().optional() };
export const drawingEngineCommandSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('apply'), ...drawingApplyFields }).strict(),
  z.object({ kind: z.literal('native-action'), ...drawingNativeActionFields }).strict(),
  z.object({ kind: z.literal('restore'), ...drawingRestoreFields }).strict(),
  z.object({ kind: z.literal('outcome'), ...drawingOutcomeFields }).strict(),
]);
