## ADDED Requirements

### Requirement: AI can inspect and discover application connections
The assistant SHALL list actual configured applications and built-in presets and scan registered Windows URI handlers through the same discovery service used by the UI, without opening applications or changing settings.
#### Scenario: Discover installed handlers
- **WHEN** discovery is requested
- **THEN** results include protocol evidence, existing configuration and matching preset IDs, and unknown routes remain unverified.

### Requirement: AI can configure applications and create real task links
The assistant SHALL install presets idempotently, validate explicit custom configurations, preview links, and create snapshotted instances for actual tasks using the shared stores. Configuration changes and external launches SHALL pass existing authorization gates.
#### Scenario: Configure a known application
- **WHEN** an authorized preset installation is repeated
- **THEN** the existing application is returned without duplicating or overwriting user templates, and UI reads the same saved state.
#### Scenario: Invalid task or template
- **WHEN** task identity, configuration or required parameters are invalid
- **THEN** no task-link instance is created.

### Requirement: Common presets accurately express vendor requirements
The system SHALL provide Outlook and WorkBuddy presets with source references and usable parameter schemas, supporting fixed HTTPS handoffs without arbitrary executable URLs. Signed WorkBuddy payloads SHALL require real externally provided signatures and SHALL NOT be fabricated.
#### Scenario: Browser handoff
- **WHEN** a fixed HTTPS preset is rendered
- **THEN** values are encoded and the fixed origin is preserved; preview does not open it.

### Requirement: Bundled skill makes the workflow discoverable
The application SHALL ship a discoverable skill that names actual tools, describes scan-to-configuration workflows and separates known templates from unknown protocol candidates.
#### Scenario: Skill catalog
- **WHEN** bundled skills are loaded
- **THEN** application-connections is listed with a routing description and its referenced tools exist.
