## Purpose

Provide usable Windows PowerShell execution on supported and unsupported MXC hosts while making the execution boundary explicit and preserving cancellation and truthful results.

## ADDED Requirements

### Requirement: Explicit backend selection
Settings SHALL offer sandbox and direct execution, default old configurations to sandbox, and apply a switch to the next command without silent fallback. Direct children SHALL use the current Windows user's permissions; application networking SHALL remain loopback-only.

#### Scenario: Unsupported sandbox host
- **WHEN** a sandbox command runs on an unsupported host
- **THEN** it fails with a clear compatibility explanation and does not execute directly

#### Scenario: User chooses direct mode
- **WHEN** the user selects direct execution and runs an approved command
- **THEN** PowerShell executes without MXC and settings disclose the child process's system filesystem/network access

#### Scenario: Windows supports containers without enumeration-only access
- **WHEN** the host reports that enumeration-only filesystem access is unavailable
- **THEN** the application omits that optional setting, validates the resulting sandbox request, and preserves filesystem allowlists and network denial

### Requirement: PowerShell execution lifecycle
Execution SHALL use PowerShell 7 or built-in Windows PowerShell, preserve Unicode output and exit codes, terminate process trees on cancellation/timeout and deny direct commands under a read-only conversation preset.

#### Scenario: Timeout or stop
- **WHEN** a command is stopped or exceeds its timeout
- **THEN** its process tree settles and the call reports cancellation or timeout
