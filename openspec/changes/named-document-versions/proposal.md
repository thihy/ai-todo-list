## Why

用户需要在文档里留下有版本号的阶段成果，以便回顾和比较两个版本。记录必须跟着文档走 —— 换个工具打开同一个文件也能看到这份账本。

## What Changes

- 进展和 Markdown 工具栏增加版本图标。
- 绘图操作区按标注、版本、导出 PNG 排列。
- 支持创建版本、查看只读内容和双栏比较。
- 版本记录直接写进原文档：Markdown 是文件尾部注释块，绘图是 JSON 顶层字段；版本号自动累加，记录只有时间与描述。
- 文档不存正文副本，历史正文由 Git 提交承载。

## Capabilities

### New Capabilities

- `named-document-versions` 提供三类文档的命名版本记录和回顾、对比能力。

## Impact

本地文档存储、Git 历史、IPC、Markdown 编辑器、绘图编辑器及版本面板。
