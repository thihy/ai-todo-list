## Purpose

Allow local model deployments to declare their actual context and output capacities so request limits, context reporting and automatic compaction remain consistent.

## ADDED Requirements

### Requirement: Editable model limits
The application SHALL offer context-window and maximum-output token fields in model settings, save them per custom instance or built-in provider/model, and reject non-positive, non-integer or unsafe numeric values and output greater than or equal to context.

#### Scenario: Save and restore a larger model
- **WHEN** the user saves context 1000000 and output 32000 and reopens settings
- **THEN** both values are preserved for that model without changing another model's settings or API key

#### Scenario: Invalid limits
- **WHEN** output is not smaller than context or a field is not a positive integer
- **THEN** saving fails with an inline explanation and preserves the editable draft

### Requirement: Consistent native runtime limits
The application SHALL use the saved capacity for status reporting and Pi-native 80% compaction checks and the saved output limit for model requests, applying changes before the next invocation without interrupting an active reply.

#### Scenario: Update an existing session
- **WHEN** the limits change between requests in an existing conversation
- **THEN** its next request uses the new model limits and compaction reserve and the status bar reports the new capacity

### Requirement: Compatible offline configuration
The application SHALL use existing defaults of 128000 context tokens and 8192 output tokens when overrides are absent or invalid on disk and SHALL NOT query an external service for metadata.

#### Scenario: Load an old configuration
- **WHEN** existing settings contain no capacity fields
- **THEN** the application loads successfully using the existing defaults
