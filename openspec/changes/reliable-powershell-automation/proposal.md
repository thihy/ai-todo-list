## Why

PowerShell currently always requires MXC ProcessContainer, which is unavailable on some Windows hosts. Manual automation also waits for a complete AI turn and hides execution failures behind a successful dispatch response.

## What Changes

- Add a persisted sandbox/direct execution setting, defaulting to sandbox without silent fallback.
- Direct PowerShell uses the current Windows user's filesystem and network permissions, explicitly authorized by the user; application transports remain loopback-only.
- Detect PowerShell 7 or built-in Windows PowerShell, preserve Unicode output, cancellation, timeout and background jobs.
- Return an immediate automation run receipt and show actual running/completed/failed outcomes.
- Run saved automation instructions as execution work rather than rescheduling or promising future work; fail clearly if unattended execution needs further user input or permission.

## Capabilities

### New Capabilities
- `windows-shell-execution`: Selectable Windows PowerShell execution backend.
- `automation-execution-feedback`: Observable manual automation dispatch and truthful completion/failure reporting.

### Modified Capabilities
None.

## Impact

Settings persistence/IPC/UI, Windows shell adapter, native Pi automation context, scheduler/service and automation status UI. No dependency changes or changes to ordinary-chat task creation confirmation.
