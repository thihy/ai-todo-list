## Why
The application disabled Pi's native automatic compaction and substituted a detached summary applied only at the next user prompt. Long tool loops therefore retained oversized context. Drawing validation also ran inside execute, after Pi's generic union validator had already rejected malformed arguments.

## What Changes
- Remove application-owned summary generation, prefix snapshots and context replacement. Enable Pi native automatic compaction and route `/compact` directly to the native session.
- Observe native context usage and compaction lifecycle for the existing status bar without changing Pi's scheduling, summary prompts or recovery.
- Validate drawing arguments in Pi's native prepareArguments hook so errors identify the actual operation branch before generic validation.

## Capabilities
### New Capabilities
- `native-context-compaction`: Pi-owned compaction within tool loops and native lifecycle reporting; supersedes the async-context-compaction change.
- `drawing-argument-preparation`: canonical drawing validation before Pi validation with focused correction guidance.
### Modified Capabilities
None.

## Impact
SDK session/runtime/prompt adapter, context status observer, drawing bridge and skill guidance, unit and Electron integration tests. No storage layout, network policy or provider dependency changes.
