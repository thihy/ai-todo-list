## Why
The user wants compaction timing in the conversation instead of a permanent status-bar completion label, and disclosure arrows beside their titles rather than at the far edge.

## What Changes
- Remove the status-bar compaction segment; retain context usage and token speed.
- Show native compaction start/end timestamps and elapsed time inline, including failure/cancellation outcomes, with replay after refresh.
- Move reasoning and shared tool disclosure arrows immediately after the title, preserving keyboard and link behavior.

## Capabilities
### New Capabilities
- `chat-compaction-lifecycle`: display-only native timing records with durable replay and adjacent disclosure arrows.
### Modified Capabilities
None.

## Impact
Native SDK event projection, session custom entries, history IPC shape, stream projection and conversation row layout. No changes to Pi compaction behavior or model context.
