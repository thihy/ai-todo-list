## ADDED Requirements
### Requirement: Conversation compaction timing
The application SHALL show native compaction start and end times inline in the conversation, with elapsed time when a start was observed, and SHALL preserve those notices after refresh without sending them to the model.

#### Scenario: Successful native compression
- **WHEN** Pi begins and completes compression
- **THEN** the conversation displays start/end timestamps and elapsed time
- **AND** the status bar does not retain a compression completion label

#### Scenario: Failure or cancellation
- **WHEN** native compression fails or is cancelled
- **THEN** the end notice reports that outcome without claiming success

### Requirement: Adjacent disclosure arrows
The application SHALL place reasoning and tool disclosure arrows immediately after their titles, before collapsed preview content.

#### Scenario: Toggle reasoning or a tool
- **WHEN** the user expands or collapses a row
- **THEN** the arrow stays beside the title and the content toggles accessibly
