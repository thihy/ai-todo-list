## Decisions
- Use the saved Enter action directly; remove transient selector state.
- Reuse shared chevron, pencil, send, close and check SVGs; add pause geometry to the same shared icon family.
- Keep current queue handlers and data; use titled, labeled 28px action buttons and a visible paused state.
- An empty streaming turn means waiting for content, not verified reasoning or connection establishment.
- Carry reasoning activity separately from turn status, clearing it on SDK thinking-end, text, tools, step end, errors and completion.
## Validation
Unit tests pin shortcut behavior and status boundaries. A real local SSE fixture verifies pending, reasoning, final text, queue pause/edit/remove/collapse and narrow layout without contacting an external service.

## Long conversation recovery
- The affected real conversation returned empty `length` stops at about 124,834 context tokens. An isolated copy reproduced summary truncation at the native summary token cap.
- Forward SDK compaction/retry phases, constrain compaction summary verbosity, and report empty/truncated replies as errors.
- Guard the session stream after compaction failure so native recovery cannot resend the same oversized context. Keep original history and pause queued messages through the existing failure path.
