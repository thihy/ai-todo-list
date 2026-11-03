## ADDED Requirements
### Requirement: Nonblocking prefix summaries
At 80% of the configured context window the application SHALL summarize an immutable pre-turn prefix asynchronously without changing or waiting for the active loop.
#### Scenario: Summary completes during E
- **GIVEN** A B C D are historical messages and E is new
- **WHEN** summary F of A B C D finishes while E is executing
- **THEN** E and its tool loop continue using the original context
- **AND** the next user request G uses F plus E and all its responses/tool results plus G
### Requirement: Safe checkpoint application
Summaries SHALL apply only at user-turn boundaries with matching snapshot ancestry. Failed, stale, cancelled or non-reducing summaries SHALL preserve context and original history.
#### Scenario: Summary fails
- **WHEN** background summarization fails
- **THEN** the current loop continues, a nonblocking error is shown and the same prefix is not retried automatically
### Requirement: Visible context usage
The application status bar SHALL show token usage, capacity, percentage, average output token speed and whether usage is estimated for the active AI conversation. Background compaction SHALL notify the frontend independently of an invocation.
#### Scenario: Background work finishes after a reply
- **WHEN** the assistant reply ends before its summary request
- **THEN** the status bar keeps showing compaction status and the composer accepts the next message
### Requirement: Live reasoning presentation
Collapsed active reasoning text SHALL have a moving highlight. The disclosure chevron SHALL be at the trailing edge and the expanded body SHALL retain the ten-line tail-following viewport.
All assistant tool disclosure rows SHALL place their chevrons after the title and summary at the far right. File links and other independent controls SHALL preserve their own interactions.
#### Scenario: Reasoning ends
- **WHEN** real reasoning ends
- **THEN** its activity animation stops without claiming that completed reasoning is still running
