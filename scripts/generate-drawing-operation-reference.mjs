import { fileURLToPath } from 'node:url';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import console from 'node:console';
import { dirname, resolve } from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import ts from 'typescript';
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Load the single pure schema module with the repository's TypeScript compiler;
// keep the generator compatible with the supported Node 20 runtime as well.
const source = await readFile(resolve(root, 'packages/contracts/src/drawing-engine-schema.ts'), 'utf8');
const javascript = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
  .replace(/from ['"]zod['"]/g, `from ${JSON.stringify(import.meta.resolve('zod'))}`);
const { drawingApplyFields, drawingOperationSchema, DRAWING_OPERATION_EXAMPLES } = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`);
const output = resolve(root, 'packages/plugin-editor-drawing/skills/drawing-mcp/references');
const schema = toJsonSchemaCompat(z.object(drawingApplyFields).strict(), { strictUnions: true, pipeStrategy: 'input' });
const dereference = value => {
  while (value?.$ref?.startsWith('#/')) value = value.$ref.slice(2).split('/').reduce((node, key) => node[key.replaceAll('~1', '/').replaceAll('~0', '~')], schema);
  return value;
};
function fieldRule(input) {
  const value = dereference(input);
  if (value.anyOf) {
    const number = value.anyOf.map(dereference).find(item => item.type === 'number');
    if (number) return `数值；兼容纯数字字符串；${bounds(number)}`;
  }
  if (value.enum) return value.enum.map(item => `\`${item}\``).join(' / ');
  if (value.const !== undefined) return `固定 \`${value.const}\``;
  if (value.type === 'string') return `string${value.minLength ? `，长度 ≥ ${value.minLength}` : ''}${value.maxLength ? `，长度 ≤ ${value.maxLength}` : ''}`;
  if (value.type === 'array') return `array，${value.minItems ?? 0}–${value.maxItems ?? '不限'} 条`;
  return value.type ?? '见 JSON Schema';
}
function bounds(value) {
  return [value.minimum !== undefined ? `≥ ${value.minimum}` : '', value.exclusiveMinimum !== undefined ? `> ${value.exclusiveMinimum}` : '', value.maximum !== undefined ? `≤ ${value.maximum}` : ''].filter(Boolean).join('，');
}
function table(object) {
  const value = dereference(object);
  return ['| 字段 | 必填 | 输入类型与范围 |', '| --- | --- | --- |', ...Object.entries(value.properties).map(([key, field]) => `| \`${key}\` | ${value.required?.includes(key) ? '是' : '否'} | ${fieldRule(field)} |`)].join('\n');
}
const operationItem = dereference(schema.properties.operations.items);
const operations = operationItem.anyOf ?? operationItem.oneOf;
if (!Array.isArray(operations)) {
  throw new Error(`Drawing operation JSON schema is not a union: ${JSON.stringify(operationItem)}`);
}
const lines = [
  '# 绘图 operation 参数参考', '',
  '> 自动生成自 `packages/contracts/src/drawing-engine-schema.ts`。更新命令：`node scripts/generate-drawing-operation-reference.mjs`。不要手改字段表、范围或示例。', '',
  '这是输入契约。MCP、内置 AI 工具和实时引擎共用该 schema；数值输入解析后统一为 JavaScript number。优先传 `262.92`；兼容 `"262.92"`、`"263"`、`"1e2"`。字符串也必须通过同样的数值范围检查。空串、单位、表达式、NaN 和 Infinity 无效。不会转换 drawingId、opId、baseRevision、元素 id 或 text。', '',
  '## 请求外层', '', table(schema), '',
  '`drawingId` 使用真实绘图引用，`baseRevision` 使用刚读取的 revision。`opId` 识别一次有界意图；超时先查询原操作结果。operations 按顺序应用，先新增节点再连接。ID 在本批及画布中不能重复。未知字段被拒绝，不能传 Excalidraw 内部 version/seed/boundElements。', '',
];
for (const operation of operations) {
  const item = dereference(operation);
  const kind = dereference(item.properties.kind).const;
  const example = DRAWING_OPERATION_EXAMPLES[kind];
  drawingOperationSchema.parse(example);
  lines.push(`## ${kind}`, '', table(item), '');
  if (kind === 'add') lines.push('### element 字段', '', table(item.properties.element), '', 'containerId 仅适用于 type=text，且 text 必须非空，目标容器不能已有绑定文字。已有容器文字请用 update。', '');
  if (kind === 'update') lines.push('### changes 字段', '', table(item.properties.changes), '', 'changes 至少包含一个字段。下表字段是否可用还取决于目标类型：箭头不可直接修改 x/y/width/height，应移动端点节点；绑定文字不可直接移动，应移动容器；文字不可直接修改 width/height，应改内容或 fontSize。', '');
  if (kind === 'connect') lines.push('只用于创建新箭头。from/to 必须是不同的矩形、椭圆或菱形节点，节点不能重叠到无法计算连线。可引用前面已 add 的节点。不能用重复 connect 修改已有箭头标签。', '');
  if (kind === 'delete') lines.push('仅删除指定真实元素及其拥有的绑定文字；其余连线解除对被删元素的绑定，不清空整图。锁定元素仍需先通过原生操作解除锁定。', '');
  lines.push('```json', JSON.stringify(example, null, 2), '```', '');
}
lines.push('## 修改现有箭头标签', '', '优先 update 真实箭头的 text。引擎会更新或创建绑定文字并保持标签与箭头关联，不需要计算文字 x/y，也不要 add 独立 text 模拟箭头标签。', '', '```json', JSON.stringify({ kind: 'update', id: 'existing-arrow', changes: { text: '上传云盘', fontSize: 16 } }, null, 2), '```', '',
  '## 引擎状态约束', '', '参数合法不等于状态合法：目标和端点必须真实存在、未锁定；版本必须匹配。全部 operation 先在工作副本中校验，出错不提交半个批次。apply 操作成功后仍需核对 liveChanged、revision 和 durable。', '',
  '## 原生 action 的渐进查询', '', '分组、对齐、分布、层级、撤销、重做等不在上述四种 operation 内。先调用 get_actions，再按返回的真实 action、enabled/available、value 示例调用 execute_action；不要在提示词中塞入或猜测整份原生 action 清单。', '',
  '需要核对完整机器可读字段时再读取同目录的 [operations.schema.json](operations.schema.json)。', '');

const files = { 'operations.md': lines.join('\n'), 'operations.schema.json': JSON.stringify(schema, null, 2) + '\n' };
// `.gitattributes` 把 `*.md` / `*.json` 固定成 `eol=crlf`，所以 Windows 检出后
// 磁盘上是 CRLF，而这里生成的是 LF。直接按字节比对会让 `--check` 在任何
// CRLF 检出上恒定失败（上游只在 LF 检出上跑过这个守卫）。比对前统一
// 行尾，只让真正的内容差异触发失败。
const normaliseEol = value => value.replace(/\r\n/g, '\n');
await mkdir(output, { recursive: true });
for (const [name, content] of Object.entries(files)) {
  const path = resolve(output, name);
  if (process.argv.includes('--check')) {
    const existing = await readFile(path, 'utf8').catch(() => '');
    if (normaliseEol(existing) !== content) throw new Error(`${name} 与当前 schema 不一致，请重新生成`);
  } else await writeFile(path, content, 'utf8');
}
console.log(process.argv.includes('--check') ? 'Drawing operation references match the schema.' : 'Generated drawing operation references.');
