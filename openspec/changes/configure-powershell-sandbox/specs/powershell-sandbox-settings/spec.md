## ADDED Requirements

### Requirement: PowerShell sandbox policy settings

The application SHALL persist explicit PowerShell sandbox read-only and read-write directory grants and the selected network policy. The application SHALL enforce read-only session restrictions. Offline mode SHALL deny ingress and egress. Outbound mode SHALL allow egress while retaining the ingress and host-loopback restrictions.

#### Scenario: An eligible session runs a sandbox command

- GIVEN a saved writable directory outside protected paths
- WHEN a session with write permission runs PowerShell in MXC
- THEN its filesystem policy includes that directory

#### Scenario: Diagnose the saved configuration

- GIVEN a saved sandbox configuration
- WHEN the user checks the sandbox
- THEN the settings show directory problems and the result of a fixed command launched in MXC
