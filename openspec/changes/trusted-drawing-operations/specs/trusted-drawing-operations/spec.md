## ADDED Requirements
### Requirement: Direct internal canvas actions
Bundled internal drawing MCP actions SHALL execute without workspace approval prompts. Unknown tools and external file/shell tools SHALL retain their existing authorization policy.
#### Scenario: Apply a valid canvas edit
- **WHEN** the assistant submits a valid internal apply_operations request under any workspace preset
- **THEN** no approval interaction is requested and realtime validation still runs
#### Scenario: Invalid or stale request
- **WHEN** a canvas edit contains invalid fields or a stale revision
- **THEN** it fails without applying the edit
### Requirement: Explicit numeric examples
Tool schemas and the shipped skill SHALL explain that coordinates are JSON numbers and may be decimals.
#### Scenario: Decimal coordinate
- **WHEN** y is 262.92
- **THEN** it passes the numeric type check
- **AND** pure numeric strings such as "262.92" pass through the same schema normalization and range checks
### Requirement: One canonical operation contract
MCP, internal model tools and the realtime engine SHALL use the shared operation schema. The schema SHALL normalize pure decimal numeric strings in numeric fields and reject expressions, units, non-finite values, out-of-range values and unsupported fields. Examples and progressive field references SHALL be generated from that schema and checked before building.
#### Scenario: Model quotes a valid decimal
- **WHEN** the model passes y as "262.92" through the internal adapter
- **THEN** the engine receives numeric y=262.92 without an AI retry
- **AND** drawingId, baseRevision and opId remain unchanged
#### Scenario: Reference drift
- **WHEN** a schema edit is not reflected in generated SKILL references
- **THEN** the build consistency check fails until references are regenerated
