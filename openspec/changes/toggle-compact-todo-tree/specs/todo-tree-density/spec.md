## ADDED Requirements

### Requirement: 可切换任务树密度
The application SHALL provide card and compact task tree modes through a labeled toolbar control, defaulting to card mode without a saved preference.

#### Scenario: 切换显示
- **WHEN** 用户切换为紧凑模式
- **THEN** 今日与普通任务树均以单行节点显示，保留层级缩进、状态、展开箭头和标题
- **AND** 长标题省略显示且可查看完整标题

### Requirement: 保留任务操作
The application SHALL preserve selection, expansion, filtering, sorting, creation and existing task actions across density changes.

#### Scenario: 已选择和折叠的任务
- **WHEN** 用户切换显示模式
- **THEN** 选中任务和两区各自的展开状态保持不变

### Requirement: 保存显示偏好
The application SHALL restore the last selected density on restart and support keyboard operation of the switch.

#### Scenario: 重启恢复
- **WHEN** 用户选择紧凑模式后重新启动应用
- **THEN** 任务树恢复紧凑模式
