# Proposal

## Why
左侧任务树的卡片占用较多垂直空间，任务较多时需要频繁滚动。

## What Changes
- 在任务列表工具栏提供卡片 / 紧凑切换。
- 紧凑模式以资源管理器式单行节点显示任务，保留层级缩进和展开箭头。
- 保存显示偏好；首次使用默认卡片模式。

## Capabilities
### New Capabilities
- `todo-tree-density`: 任务树密度切换及偏好保存。
### Modified Capabilities
无。

## Impact
涉及 TodoListPane、任务树样式和本地界面偏好；不改变任务数据及存储协议。
