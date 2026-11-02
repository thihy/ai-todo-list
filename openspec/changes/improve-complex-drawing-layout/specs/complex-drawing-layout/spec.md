## ADDED Requirements

### Requirement: Topology-driven complex layouts
The system SHALL automatically place semantic diagram nodes and route orthogonal edges for connected graphs with branches, joins and feedback, while retaining explicit grid mode.

#### Scenario: Complex project interaction diagram
- **WHEN** a diagram contains decisions, joins, shared persistence and feedback loops
- **THEN** nodes do not overlap and edge routes do not pass through unrelated nodes
- **AND** edge labels do not overlap nodes

### Requirement: Native undo for AI edits
The system SHALL capture each AI drawing mutation batch as a native undo step.

#### Scenario: Keyboard undo and redo
- **WHEN** the user presses Ctrl+Z after an AI batch
- **THEN** that batch is undone without confirmation
- **AND** Ctrl+Shift+Z restores it and the resulting scene is persisted

### Requirement: Evidence-driven execution recovery
The assistant SHALL distinguish approval rejection, cancellation and unavailability and stop the same write intent rather than varying payloads or tools to probe permission.

#### Scenario: Approval is unavailable
- **WHEN** an approval request times out or the approval UI is unavailable
- **THEN** the result does not claim that the user clicked reject
- **AND** the assistant reports unfinished work without replaying the mutation
