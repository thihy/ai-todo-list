## ADDED Requirements

### Requirement: Preserve approved UX scope
The renderer SHALL preserve existing title/progress editing, security strategies and task storage while applying the approved layout improvements.

#### Scenario: Compact resources
- **WHEN** a task has links, attachments or metadata
- **THEN** each resource section uses a single aligned row when it fits and wraps its content when needed without hiding actions

#### Scenario: Security editing
- **WHEN** the user scrolls security settings
- **THEN** save/check controls remain visible and existing fields and network-policy choices remain available

#### Scenario: Failed task refresh
- **WHEN** a task request fails
- **THEN** loading ends, cached content remains visible, and retry is available without stale requests replacing a newer task

#### Scenario: Anchored menu
- **WHEN** a property menu opens near a window edge
- **THEN** it aligns with its trigger, avoids viewport edges, and opens above when appropriate

#### Scenario: Recovery semantics
- **WHEN** the user deletes or restores a task
- **THEN** feedback states the actual recycle-bin or restoration outcome and offers recovery only after success
