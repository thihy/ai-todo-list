## Purpose

Windows assistant commands run within an explicit OS-enforced policy while
retaining Pi's native streaming, interruption and tool-result behavior.

## ADDED Requirements

### Requirement: Enforce Windows shell access boundaries

The application SHALL execute sandboxed Windows shell commands with MXC
native ProcessContainer, deny networking by default and grant file access
only to configured workspace, tool, skill and temporary paths.

#### Scenario: Workspace write with outside access denied
- **WHEN** a command in workspace-write mode writes inside the workspace and attempts to read or write an ungranted outside file
- **THEN** the workspace write succeeds and outside accesses are denied by the operating system

#### Scenario: Read-only preset
- **WHEN** the conversation changes to read-only before the next command
- **THEN** that command can read workspace content but cannot modify it

### Requirement: Preserve shell lifecycle semantics

The adapter SHALL stream command output, preserve exit codes, enforce
timeouts, terminate canceled execution and remove private temporary data.

#### Scenario: Nonzero exit
- **WHEN** PowerShell exits with code 7
- **THEN** Pi receives exit code 7 and the captured output

#### Scenario: Timeout or cancellation
- **WHEN** a running command times out or its invocation is canceled
- **THEN** execution is terminated and the operation reports interruption

### Requirement: Fail explicitly on unsupported containment

The application SHALL reject sandboxed shell execution when native MXC
cannot serve the request. Only an explicitly selected full-access preset
MAY execute through Pi's unrestricted local shell backend.

#### Scenario: Unsupported host
- **WHEN** ProcessContainer is unavailable or request probing fails
- **THEN** the tool reports the incompatibility without unrestricted fallback
