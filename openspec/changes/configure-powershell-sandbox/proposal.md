## Why

MXC failures are difficult to diagnose when users cannot see which directories a shell can access or whether the host can launch the sandbox.

## What Changes

- Add a Security page for PowerShell sandbox directory grants, network policy status, and a local launch check.

## Capabilities

### New Capabilities

- `powershell-sandbox-settings` for shell policy configuration and diagnostics.

### Modified Capabilities

## Impact

Settings, IPC, and the Windows PowerShell adapter.
