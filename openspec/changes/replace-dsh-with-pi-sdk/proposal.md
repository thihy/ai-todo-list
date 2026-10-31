## Why

DSH is difficult to embed and couples application behavior to an external
plugin container. Use Pi's supported SDK and let the application own its
domain tools, UI and permissions.

## What Changes

- Remove DSH packages, patches and runtime implementation from this worktree.
- Use Pi agent sessions, persistence, compaction, skills and native tools.
- Preserve task intent, tools, approvals, images, conversation state and UI.
- Use Microsoft MXC for Windows shell containment through Pi's operations API.

## Capabilities

### New Capabilities

- `windows-shell-containment`: Native Windows filesystem/network containment,
  streaming, cancellation, timeout and explicit unsupported-host errors.

### Modified Capabilities

None. Existing application task and storage contracts remain applicable.

## Impact

Main-process AI runtime, IPC, renderer AI components, package dependencies,
application resources and integration tests. Electron 44 is updated within
its existing major version to satisfy MXC's Windows Node stdio requirement.
