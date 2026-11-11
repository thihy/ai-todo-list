## ADDED Requirements

### Requirement: 版本记录写在原文档里

进展、Markdown 和绘图 SHALL 把版本记录直接写进文档本身 —— Markdown 是文件尾部的注释块，绘图是 JSON 顶层字段 —— 不另存 JSON 信封，也不另存正文副本。

#### Scenario: 创建版本

- WHEN 用户创建版本
- THEN 系统在文档里追加一条记录（版本号、时间、描述），失败时保留用户输入并显示错误

#### Scenario: 版本号自动累加

- WHEN 用户在同一文档里连续创建版本
- THEN 版本号依次为 1、2、3……，由系统决定，用户不填写版本号

#### Scenario: 记录不干扰正文

- WHEN 编辑器或 AI 改写正文
- THEN 版本记录原样保留，上层只看到正文

### Requirement: 历史回顾和双栏对比

用户 SHALL 能查看当前文档的版本列表、说明及只读预览，并选择两个版本进行双栏对比。

#### Scenario: 对比 Markdown

- WHEN 用户选择进展或 Markdown 的两个版本
- THEN 左右展示内容并标识增删变化

#### Scenario: 对比绘图

- WHEN 用户选择绘图的两个版本
- THEN 左右展示只读画布并支持同步缩放和平移

### Requirement: 入口与存储兼容

系统 SHALL 在进展和 Markdown 工具栏提供版本图标，在绘图导出 PNG 左侧按标注、版本排列，且版本管理与 Git 历史共同工作。

#### Scenario: 文档改名

- WHEN 用户在应用内重命名有版本的文档
- THEN 新名称下仍可查看原有版本

#### Scenario: Git 不可用

- WHEN Git 不可用时创建版本
- THEN 版本记录照常写入文档，只有历史正文无法回顾
