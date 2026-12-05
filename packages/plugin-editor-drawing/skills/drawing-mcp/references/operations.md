# 绘图 operation 参数参考

> 自动生成自 `packages/contracts/src/drawing-engine-schema.ts`。更新命令：`node scripts/generate-drawing-operation-reference.mjs`。不要手改字段表、范围或示例。

这是输入契约。MCP、内置 AI 工具和实时引擎共用该 schema；数值输入解析后统一为 JavaScript number。优先传 `262.92`；兼容 `"262.92"`、`"263"`、`"1e2"`。字符串也必须通过同样的数值范围检查。空串、单位、表达式、NaN 和 Infinity 无效。不会转换 drawingId、opId、baseRevision、元素 id 或 text。

## 请求外层

| 字段 | 必填 | 输入类型与范围 |
| --- | --- | --- |
| `drawingId` | 是 | string，长度 ≥ 1，长度 ≤ 4096 |
| `opId` | 是 | string，长度 ≥ 1，长度 ≤ 128 |
| `baseRevision` | 是 | string，长度 ≥ 1，长度 ≤ 128 |
| `operations` | 是 | array，1–100 条 |

`drawingId` 使用真实绘图引用，`baseRevision` 使用刚读取的 revision。`opId` 识别一次有界意图；超时先查询原操作结果。operations 按顺序应用，先新增节点再连接。ID 在本批及画布中不能重复。未知字段被拒绝，不能传 Excalidraw 内部 version/seed/boundElements。

## add

| 字段 | 必填 | 输入类型与范围 |
| --- | --- | --- |
| `kind` | 是 | 固定 `add` |
| `element` | 是 | object |

### element 字段

| 字段 | 必填 | 输入类型与范围 |
| --- | --- | --- |
| `points` | 否 | array，2–128 条 |
| `pathStyle` | 否 | `polyline` / `curve` |
| `x` | 是 | 数值；兼容纯数字字符串；≥ -1000000，≤ 1000000 |
| `y` | 是 | 数值；兼容纯数字字符串；≥ -1000000，≤ 1000000 |
| `width` | 否 | 数值；兼容纯数字字符串；> 0，≤ 100000 |
| `height` | 否 | 数值；兼容纯数字字符串；> 0，≤ 100000 |
| `text` | 否 | string，长度 ≤ 10000 |
| `fontSize` | 否 | 数值；兼容纯数字字符串；≥ 8，≤ 256 |
| `textAlign` | 否 | `left` / `center` / `right` |
| `verticalAlign` | 否 | `top` / `middle` / `bottom` |
| `strokeColor` | 否 | string，长度 ≥ 1，长度 ≤ 64 |
| `backgroundColor` | 否 | string，长度 ≥ 1，长度 ≤ 64 |
| `strokeWidth` | 否 | 数值；兼容纯数字字符串；≥ 0.1，≤ 20 |
| `opacity` | 否 | 数值；兼容纯数字字符串；≥ 0，≤ 100 |
| `roughness` | 否 | 数值；兼容纯数字字符串；≥ 0，≤ 3 |
| `fillStyle` | 否 | `hachure` / `cross-hatch` / `solid` / `zigzag` |
| `strokeStyle` | 否 | `solid` / `dashed` / `dotted` |
| `id` | 是 | string，长度 ≥ 1，长度 ≤ 128 |
| `type` | 是 | `rectangle` / `ellipse` / `diamond` / `text` / `line` / `arrow` |
| `containerId` | 否 | string，长度 ≥ 1，长度 ≤ 128 |

containerId 仅适用于 type=text，且 text 必须非空，目标容器不能已有绑定文字。已有容器文字请用 update。

```json
{
  "kind": "add",
  "element": {
    "id": "new-label",
    "type": "text",
    "x": 120,
    "y": 262.92,
    "text": "补充说明"
  }
}
```

## update

| 字段 | 必填 | 输入类型与范围 |
| --- | --- | --- |
| `kind` | 是 | 固定 `update` |
| `id` | 是 | string，长度 ≥ 1，长度 ≤ 128 |
| `changes` | 是 | object |

### changes 字段

| 字段 | 必填 | 输入类型与范围 |
| --- | --- | --- |
| `points` | 否 | array，2–128 条 |
| `pathStyle` | 否 | `polyline` / `curve` |
| `x` | 否 | 数值；兼容纯数字字符串；≥ -1000000，≤ 1000000 |
| `y` | 否 | 数值；兼容纯数字字符串；≥ -1000000，≤ 1000000 |
| `width` | 否 | 数值；兼容纯数字字符串；> 0，≤ 100000 |
| `height` | 否 | 数值；兼容纯数字字符串；> 0，≤ 100000 |
| `text` | 否 | string，长度 ≤ 10000 |
| `fontSize` | 否 | 数值；兼容纯数字字符串；≥ 8，≤ 256 |
| `textAlign` | 否 | `left` / `center` / `right` |
| `verticalAlign` | 否 | `top` / `middle` / `bottom` |
| `strokeColor` | 否 | string，长度 ≥ 1，长度 ≤ 64 |
| `backgroundColor` | 否 | string，长度 ≥ 1，长度 ≤ 64 |
| `strokeWidth` | 否 | 数值；兼容纯数字字符串；≥ 0.1，≤ 20 |
| `opacity` | 否 | 数值；兼容纯数字字符串；≥ 0，≤ 100 |
| `roughness` | 否 | 数值；兼容纯数字字符串；≥ 0，≤ 3 |
| `fillStyle` | 否 | `hachure` / `cross-hatch` / `solid` / `zigzag` |
| `strokeStyle` | 否 | `solid` / `dashed` / `dotted` |

changes 至少包含一个字段。下表字段是否可用还取决于目标类型：箭头不可直接修改 x/y/width/height，应移动端点节点；绑定文字不可直接移动，应移动容器；文字不可直接修改 width/height，应改内容或 fontSize。

```json
{
  "kind": "update",
  "id": "existing-node",
  "changes": {
    "text": "新文字",
    "x": 120,
    "y": 262.92
  }
}
```

## connect

| 字段 | 必填 | 输入类型与范围 |
| --- | --- | --- |
| `kind` | 是 | 固定 `connect` |
| `id` | 是 | string，长度 ≥ 1，长度 ≤ 128 |
| `from` | 是 | string，长度 ≥ 1，长度 ≤ 128 |
| `to` | 是 | string，长度 ≥ 1，长度 ≤ 128 |
| `label` | 否 | string，长度 ≤ 10000 |
| `strokeColor` | 否 | string，长度 ≥ 1，长度 ≤ 64 |
| `points` | 否 | array，1–126 条 |
| `pathStyle` | 否 | `polyline` / `curve` |

只用于创建新箭头。from/to 必须是不同的矩形、椭圆或菱形节点，节点不能重叠到无法计算连线。可引用前面已 add 的节点。不能用重复 connect 修改已有箭头标签。

```json
{
  "kind": "connect",
  "id": "new-edge",
  "from": "existing-node",
  "to": "other-node",
  "label": "数据流",
  "points": [
    [
      200,
      80
    ],
    [
      380,
      80
    ]
  ],
  "pathStyle": "curve"
}
```

## delete

| 字段 | 必填 | 输入类型与范围 |
| --- | --- | --- |
| `kind` | 是 | 固定 `delete` |
| `id` | 是 | string，长度 ≥ 1，长度 ≤ 128 |

仅删除指定真实元素及其拥有的绑定文字；其余连线解除对被删元素的绑定，不清空整图。锁定元素仍需先通过原生操作解除锁定。

```json
{
  "kind": "delete",
  "id": "obsolete-element"
}
```

## 修改现有箭头标签

优先 update 真实箭头的 text。引擎会更新或创建绑定文字并保持标签与箭头关联，不需要计算文字 x/y，也不要 add 独立 text 模拟箭头标签。

```json
{
  "kind": "update",
  "id": "existing-arrow",
  "changes": {
    "text": "上传云盘",
    "fontSize": 16
  }
}
```

## 引擎状态约束

参数合法不等于状态合法：目标和端点必须真实存在、未锁定；版本必须匹配。全部 operation 先在工作副本中校验，出错不提交半个批次。apply 操作成功后仍需核对 liveChanged、revision 和 durable。

## 原生 action 的渐进查询

分组、对齐、分布、层级、撤销、重做等不在上述四种 operation 内。先调用 get_actions，再按返回的真实 action、enabled/available、value 示例调用 execute_action；不要在提示词中塞入或猜测整份原生 action 清单。

需要核对完整机器可读字段时再读取同目录的 [operations.schema.json](operations.schema.json)。
