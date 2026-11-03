## ADDED Requirements
### Requirement: Compact queue controls
The assistant SHALL omit the send-mode selector and retain configured send/steer shortcuts. Queue controls SHALL use shared SVG icons with accessible labels and hover titles.
#### Scenario: Edit pending messages
- **WHEN** a user pauses, edits, removes or collapses queued messages
- **THEN** queue behavior is preserved and controls remain usable in a narrow assistant pane
### Requirement: Evidence-based activity labels
The assistant SHALL label an empty running response as waiting, and SHALL NOT claim reasoning or background execution solely because a request is pending.
#### Scenario: No response content yet
- **WHEN** a request is running without received content
- **THEN** the UI displays waiting for AI response and no thinking claim
#### Scenario: Reasoning ends before the request
- **WHEN** the SDK signals reasoning completion, text output or a tool call
- **THEN** received reasoning remains visible but its running state stops
### Requirement: Visible context recovery failures
The assistant SHALL display native history compaction and retry activity. Failed compaction SHALL stop further requests with the oversized context. Empty or truncated model replies SHALL produce an explicit error instead of a successful blank turn.
#### Scenario: Compaction cannot complete
- **WHEN** the SDK reports a compaction failure
- **THEN** the turn settles with a clear error, the queue pauses, and existing history is preserved
#### Scenario: Provider returns empty output
- **WHEN** the model finishes without text or finishes with a length stop
- **THEN** the application reports the failed or incomplete response instead of silently succeeding
### Requirement: Bounded live reasoning disclosure
The reasoning disclosure SHALL show animated trailing dots while collapsed and actively receiving reasoning. Expanded reasoning SHALL show at most ten visual lines in an internal scroll area and follow the newest content on opening and updates.
#### Scenario: Streaming reasoning grows
- **WHEN** the user expands reasoning longer than ten lines and more content arrives
- **THEN** the internal scrollbar follows the end while the disclosure height stays bounded
