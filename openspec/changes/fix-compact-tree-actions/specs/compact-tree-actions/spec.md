## Purpose

Ensure compact task trees support the same subtask creation actions as cards while keeping hierarchy, status icons and text aligned during interaction.

## ADDED Requirements

### Requirement: Compact subtask creation
Compact task rows SHALL expose their existing add-subtask SVG control on hover/focus or selection, keep the control within the row bounds, and create a real child of the chosen task with continuous input and cancellation.

#### Scenario: Create from a leaf
- **WHEN** the user adds and submits a subtask under a compact leaf row
- **THEN** the task is persisted with the leaf's real parent ID, becomes visible, and input remains focused for another child

### Requirement: Stable icon columns
Sibling leaves and branches SHALL reserve equal expand slots and align their status icons and titles, including after hover, selection and creation.

#### Scenario: Leaf becomes a branch
- **WHEN** a first child is created under a leaf
- **THEN** the new expand button occupies the reserved slot without shifting that parent's status icon

### Requirement: Card compatibility
Card mode SHALL keep its existing controls and layout while displaying tasks created in compact mode.

#### Scenario: Switch back to cards
- **WHEN** the user switches after creating compact subtasks
- **THEN** the same persisted tree and add-subtask action are available
