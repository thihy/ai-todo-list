## Why
Blocking history compaction delays or interrupts the active tool loop. Users need context usage visibility and background compaction with an exact snapshot boundary.
## What Changes
- Show context tokens, capacity, percentage and background summary state below the composer.
- At 80%, summarize the pre-turn prefix asynchronously while the current loop retains its original context.
- Apply a successful summary only before the next user turn, preserving every message after the snapshot boundary and all original history.
- Animate collapsed reasoning text and place its disclosure chevron at the trailing edge.
## Capabilities
### New Capabilities
- `async-context-compaction`: snapshot-based nonblocking context reduction and usage feedback.
### Modified Capabilities
None.
## Impact
Native Pi sessions, runtime lifecycle, context IPC/events, assistant footer and reasoning disclosure. No new network endpoints or dependencies.
