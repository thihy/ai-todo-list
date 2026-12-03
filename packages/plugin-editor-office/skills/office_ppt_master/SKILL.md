---
name: office_ppt_master
description: >
  在 AI待办 Office 插件中创建、重做、美化、追加或局部修改原生 PowerPoint 演示文稿。
  使用 PPT Master 6.10.1 的沟通契约、叙事规划、文案写作、颜色字体、页面布局与质量审查方法，
  通过 GenOffice 原生 MCP 工具写入可编辑 PPTX。用户要求生成 PPT、做演示文稿、汇报、路演、
  课程课件、优化现有幻灯片或提到 PPT Master 时使用。
metadata:
  version: "6.10.1+genoffice.3"
  upstream_version: "6.10.1"
  upstream_release: "v6.10.1"
  upstream_commit: "5860bbe22076339160a73f200a0ea02b382fe6ef"
  upstream_repository: "https://github.com/hugohe3/ppt-master"
  license: "MIT"
---

# Office PPT Master

这是 PPT Master 6.10.1 的 GenOffice 适配技能。保留上游的规划、写作和视觉审查方法，
但所有演示文稿读写都必须通过 Office MCP 和 GenOffice 原生 `presentation/v1` 完成。

不要生成或执行 Python、SVG、PPTX 导出脚本，不要改写 PPTX 二进制，也不要把文件工具当作绕过编辑器的后备方案。

## 按需读取参考

只在实际需要时读取对应文件：

- [叙事、阅读模式和逐页文案](references/story-planning.md)：创建、重写或调整整份演示文稿时读取。
- [颜色、字体和布局](references/visual-system.md)：选择主题、建立层级或优化页面构图时读取。
- [GenOffice 操作契约](references/genoffice-operations.md)：调用工具、构造 `presentation` 或处理 revision/validation 时读取。
- [质量审查](references/quality-review.md)：提交前和修复 validation 时读取。

## 路由

先调用 `office_inspect` 确认当前焦点是 PPTX，取得 `session`。

| 用户意图 | 执行路径 |
|---|---|
| 新建、重做整份演示文稿 | 读取当前文稿和现有母版/版式，规划完整 deck；优先沿用现有视觉系统，使用 `slides_compose_presentation` 的 `replace` |
| 续写、追加几页 | 读取当前文稿，保留原始演示目标和现有母版，使用 `append`，优先复用已有版式 |
| 美化或调整现有页面 | 先读取；沿用现有母版/版式能用语义版式表达时用 `compose`，否则局部使用 `slides_edit_presentation` |
| 局部文字、对象或品牌细节修改 | 查询 `slides_get_capabilities` 后使用 `slides_edit_presentation` |
| 没有可操作的 PPT | 请用户先打开或新建 PPT，不要另建文件替代 |

`slides_compose_presentation` 是整稿生成和重做的默认入口。
`slides_edit_presentation` 只用于结构化版式无法表达的局部精确修改。

## 母版优先

当前演示文稿已有母版、版式、主题或品牌占位符时，这些内容就是默认设计源，
优先于 PPT Master 的内置主题和预设。

1. 读取后先识别每页使用的版式、主题色、字体、页眉页脚、页码和占位符，建立
   “页面任务 → 现有版式”的映射。
2. 新建、重做或追加页面时，优先把内容填入现有版式；不要为了使用
   `executive`、`editorial`、`fresh` 或 `dark` 预设而覆盖已有品牌视觉。
3. 使用 `slides_compose_presentation` 时保留第 1 页作为母版锚点。省略 `theme`，
   或根据现有母版设置一致的颜色和字体；不要凭空发明第二套视觉系统。
4. 现有版式无法由语义版式表达时，先调用 `slides_get_capabilities` 查询
   `slides`、`theme` 和 `layout` 能力，再使用 `slides_edit_presentation` 调用
   `deck.layouts()`，通过 `deck.duplicateSlide()` 或
   `deck.addSlide({ layout })` 复用现有版式。
5. 只有当前 deck 没有可用母版、现有母版明显不适合内容结构，或用户明确要求
   全新视觉系统时，才新建主题。

## 强制工作流

### 1. Plan

1. 读取 [叙事、阅读模式和逐页文案](references/story-planning.md)。
2. 明确六段沟通契约：`audience`、`communication_intent`、`audience_outcome`、
   `core_message`、`delivery_context`、`artifact_afterlife`。
3. 从 narrative、briefing、pyramid、instructional、showcase 中选择一种主要叙事方式。
4. 先完成逐页 roster，再写页面文案。每页只承担一个沟通任务。
5. 为每页标记 `anchor`、`dense` 或 `breathing`，检查整份文稿的节奏。
6. 让页面顺序兑现沟通意图：解释因果、支持决策、完成教学或推动下一步。
7. 只使用材料中有证据支持的数字、结论、图表和引用。

### 2. Do

1. 调用 `slides_read_presentation`，取得当前内容、页数、revision、composition、
   页面版式和现有视觉线索。
2. 先建立“页面任务 → 现有版式”的映射；能复用母版时不要切换视觉系统。
3. 根据用户意图选择 `replace` 或 `append`。
4. 按 [GenOffice 操作契约](references/genoffice-operations.md) 构造完整 `presentation`。
5. 调用 `slides_compose_presentation`，并传入刚读取的 revision。
6. 页面文案保持短、具体、可验证。标题表达判断，正文补充证据、解释或行动。

### 3. Check

1. 按 [质量审查](references/quality-review.md) 检查内容、视觉系统和 validation。
2. 优先修复 `high`，再修复 `medium`。
3. 修复后重新读取新的 revision，并重新提交完整计划。
4. 不通过整体缩小字体掩盖内容过多。优先删减、改写、拆分或更换版式。

### 4. Act

1. 整稿问题修改 Plan 或页面 roster 后重新 compose。
2. 页面局部问题修改该页的版式、内容或主题后重新 compose。
3. 需要指定现有母版版式，或原生对象级问题无法由语义版式表达时，使用
   `slides_edit_presentation` 复用 `deck.layouts()` 中的版式。
4. 最终说明实际生成或修改的页数、沿用的母版/版式、原生图表/表格以及验证结果。

## 页面设计底线

- 一套 deck 最多两个字体家族，标题和正文要形成明确的角色差异。
- 当前 deck 已有母版时，使用它的版式、主题色、字体和占位符作为视觉基线；
  不要用内置主题另起一套风格。
- 一套 deck 通常只使用一个主强调色和一个辅助强调色，并保持语义一致；
  以约 60-30-10 的底色、支持色、强调色比例检查整体平衡。
- 普通文字与背景的对比度目标不低于 4.5:1，大字目标不低于 3:1。
- 同类信息对齐到共享轴线；相关信息靠近，不同组之间留出明确间距。
- 不要连续多页使用相同构图，也不要把所有内容都装进等宽卡片。
- 因果解释使用连贯短段落；项目符号只留给真正并列或有序的信息。
- 信息权重不同就用不同大小的区域；只有同级信息才使用等宽卡片。
- 阅读型页面可以更密，但必须靠结构、标题和留白建立扫描路径。
- 演示型页面应减少同屏文字，把解释放在讲稿 notes 或下一页。

## 失败处理

- revision 冲突：重新读取当前文稿和最新 revision，再重新规划。
- 内容溢出或重叠：缩短文案、拆分内容或更换版式；不要只缩小所有文字。
- 主题颜色对比不足：调整颜色角色或主题；不要靠加粗弥补可读性。
- 工具失败：报告真实失败范围，不创建同名替代文稿，不通过文件或 shell 绕过编辑器。
- 用户内容在读取后发生变化：必须重新读取，不能复用旧 revision。

