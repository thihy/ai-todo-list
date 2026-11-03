## ADDED Requirements
### Requirement: Validate drawing arguments before generic Pi validation
The application SHALL use Pi prepareArguments with the same strict schema exposed by MCP. Invalid arguments SHALL fail before drawing mutation with a precise operation path and relevant kind guidance.

#### Scenario: Incorrect coordinate
- **WHEN** an add operation supplies an expression or unit for y
- **THEN** the tool result identifies operations.N.element.y and the add example
- **AND** it does not report missing connect/update fields

#### Scenario: Invalid shape and retry
- **WHEN** the model mixes element and changes or omits a required field
- **THEN** no drawing command executes and the original model arguments remain intact
- **AND** a subsequent canonical request executes through the unchanged MCP schema
