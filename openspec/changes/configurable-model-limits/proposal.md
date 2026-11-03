## Why

Every model is currently registered with a 128,000-token context window and an 8,192-token output limit. Users need to declare their local service's actual limits so usage reporting and Pi's native compaction use the correct capacity.

## What Changes

- Add context-window and maximum-output token settings to the model editor.
- Persist limits per custom instance and per provider/model for built-in selections.
- Validate positive integer values and require output to be smaller than context.
- Apply saved limits before the next request, including existing sessions and native compaction's 80% threshold.
- Keep existing defaults when old configurations lack these fields. No network discovery.

## Capabilities

### New Capabilities
- `model-token-limits`: User-configured model capacity and output limits.

### Modified Capabilities
None.

## Impact

Shared settings types, settings persistence and IPC, model settings UI, endpoint resolution, Pi registration and native compaction settings. No dependency changes. Removing overrides restores previous defaults.
