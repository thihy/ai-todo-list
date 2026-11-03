## Why

Compact task rows inherit inline-size containment from the card metadata line, collapsing their action area and clipping subtask creation. Conditional expand buttons also shift sibling status icons horizontally.

## What Changes

- Size compact actions by their real content and reserve their width while hidden.
- Reserve an equal expand slot for leaves and branches; preserve selection geometry.
- Retain existing SVG actions, StatusSelect and subtask creation behavior.

## Capabilities

### New Capabilities
- `compact-tree-actions`: Usable compact tree actions and aligned icon columns.

### Modified Capabilities
None.

## Impact

Task-row markup and task-list density stylesheet only, plus an Electron regression covering layout and persisted subtask creation. No IPC, database or task semantics changes.
