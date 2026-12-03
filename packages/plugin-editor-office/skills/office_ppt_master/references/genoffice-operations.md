# GenOffice 操作契约

所有 PPT 操作都针对当前可见、已保存到任务目录的 PPTX。

## 1. 工具

| 工具 | 用途 |
|---|---|
| `office_inspect` | 绑定当前焦点文档，返回 `session` |
| `slides_read_presentation` | 读取当前演示文稿、revision 和 composition |
| `slides_compose_presentation` | 用语义 deck schema 整稿生成或追加页面 |
| `slides_get_capabilities` | 查询 GenOffice `presentation/v1` 字段、枚举和示例 |
| `slides_edit_presentation` | 通过受限原生程序做局部精确修改 |

不要把 `slides_compose_presentation` 当成任意程序执行器，也不要在普通生成中手写大段 `presentation/v1`。

## 2. 读取

1. 调用 `office_inspect`，确认当前文档是 PPTX。
2. 调用 `slides_read_presentation`，传入 `session`。
3. 保存返回的 `revision`。任何写入都必须使用刚刚读取的 revision。
4. 如果用户期间编辑了文稿，重新读取，不复用旧 revision。

## 3. 母版和版式优先

当前 PPT 已有母版、版式、主题或品牌占位符时，它们是默认设计源，优先于
PPT Master 的内置主题预设。

1. 从读取结果识别每页的 `layout`、元素角色、颜色、字体、页眉页脚和占位符。
2. 先建立“页面任务 → 现有版式”的映射，再决定 `replace` 或 `append`。
3. `slides_compose_presentation` 会保留第 1 页作为母版锚点；已有 deck 应省略
   `theme`，或按现有母版设置一致的颜色和字体。不要用 `executive`、`editorial`、
   `fresh`、`dark` 预设覆盖用户品牌视觉。
4. 语义版式无法表达时，调用
   `slides_get_capabilities({ topics: ["slides", "theme", "layout"], operation: "add" })`，
   再用 `slides_edit_presentation` 和 `deck.layouts()` 选择现有版式；
   需要复制某页结构时优先 `deck.duplicateSlide()`，需要新增页时使用
   `deck.addSlide({ layout })`。
5. 不要主动调用 `deck.setTheme()` 给已有母版换肤。只有当前 deck 没有可用母版、
   现有母版明显不适合内容结构，或用户明确要求全新视觉系统时，才建立新主题。

## 4. 整稿生成或追加

`slides_compose_presentation` 的参数：

```json
{
  "session": "office_inspect 返回的 session",
  "revision": "slides_read_presentation 返回的 revision",
  "presentation": {
    "mode": "replace",
    "theme": {
      "preset": "executive",
      "name": "可选的主题名称",
      "colors": {
        "background": "#F4F7FB",
        "surface": "#FFFFFF",
        "text": "#172033",
        "muted": "#657086",
        "accent": "#2563EB",
        "accentAlt": "#0F766E",
        "onAccent": "#FFFFFF",
        "line": "#D9E1EC"
      },
      "majorFont": "Aptos Display",
      "minorFont": "Microsoft YaHei UI"
    },
    "slides": []
  }
}
```

`mode`：

- `replace`：清空当前 deck 后重建。
- `append`：保留现有页面，在末尾追加。

`presentation` 的限制：

- 每次 1-40 页；`replace` 和 `append` 都必须提供完整 `slides` 数组。
- `theme` 可省略；`preset` 为 `executive`、`editorial`、`fresh` 或 `dark`。
- `theme.name` 最多 60 字符；`majorFont` 和 `minorFont` 最多 80 字符。
- `theme.colors` 的八个角色都只接受 `#RRGGBB`。
- 颜色、字号和字体必须从标题、正文和辅助信息的角色出发，不要用每页覆盖主题制造不一致。

只支持以下 layout：

`cover`、`section`、`statement`、`bullets`、`cards`、`comparison`、`timeline`、
`metrics`、`chart`、`table`、`quote`、`closing`

每页必须有 `layout` 和 `title`。其他字段按 layout 使用：

- 通用文字：`title` 最多 160 字符，`eyebrow` 最多 60，`subtitle` 最多 220，
  `body` 最多 500，`notes` 最多 3,000。
- `bullets`：`bullets[]`，最多 6 项。
- `cards`：`cards[]`，2-4 项。
- `comparison`：`columns[]`，恰好 2 项。
- `timeline`：`timeline[]`，2-4 项。
- `metrics`：`metrics[]`，2-4 项。
- `chart`：`chart`，2-8 个分类，1-3 个 series，每个 series 提供 2-8 个有限数值。
- `table`：`table`，2-6 列、1-8 行，每行 2-6 个单元格。
- `quote`：`quote.text`，可带 `attribution`。
- 所有页面可带 `background`（`#RRGGBB`）和 `transition`；transition 只能使用
  `none`、`morph`、`fade`、`push`、`wipe`、`split`、`circle`、`cover`、`pull`、
  `dissolve`、`zoom` 或 `random`。

不要为缺少必要内容的 layout 编造数组。选择能表达当前信息的其他版式。
`notes` 用于补充讲稿，不要复制整页文案；独立阅读场景需要的信息应进入页面结构，
而不是只放在备注里。

## 5. 局部修改

只有以下情况使用 `slides_edit_presentation`：

- 调整现有原生对象的精确位置、样式或层级。
- 修改语义版式没有覆盖的品牌细节。
- 在已生成 deck 中做小范围局部修改。

流程：

1. 调用 `slides_get_capabilities`，按需查看 `layout`、`add`、`update` 和 `workflow`。
2. 重新调用 `slides_read_presentation` 获取最新 revision。
3. 编写尽量小的受限程序。
4. 调用 `slides_edit_presentation`。
5. 检查返回的 diff、revision 和 validation。

禁止：

- Python、Node 或其他外部脚本。
- SVG 生成和 SVG 转 PPTX。
- 直接读写 PPTX 二进制。
- 通过 shell 或文件工具绕过实时 Office 编辑器。
- 为了修复一个局部问题重建整份文稿。

## 6. Validation

GenOffice 会返回结构 validation：

| Code | 处理 |
|---|---|
| `TEXT_OVERLAP_RISK` | 高优先；移动、缩短或拆页 |
| `TEXT_DECORATION_OVERLAP_RISK` | 高优先；移开装饰线或文本 |
| `INVALID_ELEMENT_BOX` | 高优先；修正尺寸和位置 |
| `TEXT_OVERFLOW_RISK` | 缩短文案、改变版式或拆页 |
| `TEXT_NEAR_SLIDE_EDGE` | 扩大安全边距 |
| `ELEMENT_OUT_OF_BOUNDS` | 把对象移回画布 |
| `OVERSIZED_TEXT_BOX` | 缩短文本框或调整内容区域 |
| `EMPTY_CONTENT_FRAME` | 填入真实内容或删除空容器 |
| `EMPTY_FRAME_RISK` | 确认是装饰，否则删除或补内容 |

`validation.summary.qualityPassed` 在存在错误或 high 风险时为 false。
它只验证结构和排版风险，不会判断内容价值、品牌准确性或视觉审美。

## 7. 冲突和失败

- `revision` 冲突：重新读取，重新生成计划或局部程序。
- `validation` 未通过：优先修改 plan，而不是逐页修补生成后的坐标。
- 工具返回失败：说明真实失败范围，不伪造成功。
- 当前没有 PPT：让用户先打开或创建 PPT。
- 看不到当前编辑器：不要创建另一个文件替代。

