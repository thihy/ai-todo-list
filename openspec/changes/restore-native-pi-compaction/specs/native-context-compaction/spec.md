## ADDED Requirements
### Requirement: Pi owns context compaction
The application SHALL enable Pi automatic compaction at the configured 80% threshold and delegate summary generation, cut points, checkpoint persistence and recovery to AgentSession. It SHALL NOT independently summarize or replace session context.

#### Scenario: Tool loop crosses threshold
- **WHEN** tools finish during one user request and context crosses the threshold
- **THEN** Pi checks and compacts before the next assistant request, without waiting for another user input
- **AND** surviving tool calls and results remain paired

#### Scenario: Native state presentation
- **WHEN** Pi emits compaction lifecycle events
- **THEN** the application displays the actual running, failed or completed state
- **AND** a successful reply remains successful if subsequent threshold compaction fails

#### Scenario: Manual compaction
- **WHEN** the user submits `/compact` with optional instructions
- **THEN** the application invokes session.compact with those instructions and reports its actual result

#### Scenario: Native recovery and persistence
- **WHEN** context overflow occurs or a compacted session is reopened
- **THEN** Pi owns recovery and reconstructs its saved summary and retained messages
