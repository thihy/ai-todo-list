## ADDED Requirements
### Requirement: Fixed loopback-only communication
The application MUST prohibit public and LAN connections and permit local loopback services and bundled/local resources. User permission presets MUST NOT broaden network access.

#### Scenario: Application requests an external destination
- **WHEN** Chromium or Node attempts a public/LAN request or remote DNS lookup
- **THEN** the transport rejects it before establishing the connection

#### Scenario: A local service redirects elsewhere
- **WHEN** a local HTTP service returns a redirect
- **THEN** application fetch does not follow it to another destination

#### Scenario: Local AI and drawing MCP
- **WHEN** a configured AI endpoint or drawing MCP uses loopback
- **THEN** local communication continues under the same policy

### Requirement: No online UI or updating
The application SHALL remove online update controls and external drawing links, public library browsing/publishing and remote font loading. Native local file operations and local library use SHALL remain available.

#### Scenario: Legacy update preference or IPC request
- **WHEN** an older configuration enables updates or a caller invokes a retained update IPC channel
- **THEN** no updater starts and update requests fail with the offline-policy explanation

### Requirement: Network-isolated command execution
The application MUST retain network-denying command containment even in full-access mode and MUST fail closed when containment is unavailable.

#### Scenario: Full-access command
- **WHEN** AI executes a shell command under full-access permission
- **THEN** the command cannot bypass the network-denying sandbox through an unrestricted local backend
