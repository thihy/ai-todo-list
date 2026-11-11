## ADDED Requirements

### Requirement: 创建用户版本

进展、Markdown 和绘图 SHALL 支持创建带名称、说明、创建时间和完整内容的不可变版本。

#### Scenario: 保存当前编辑内容

- WHEN 用户创建版本
- THEN 系统保存当前编辑内容后创建快照，失败时保留用户输入并显示错误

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

- WHEN 用户在 Git 不可用时创建或回顾版本
- THEN 命名版本功能正常工作
