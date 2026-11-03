## Decisions
- Observe Pi lifecycle events in the existing native prompt/manual adapters. Record timestamped start/end notices in SessionManager custom entries; these entries never enter model messages or summary content.
- Reuse the same validated notice shape for live stream and history replay, preserving ordering and timestamps. Show duration only when a genuine start event exists. Never invent old start times.
- Render subtle inline rows using the existing history SVG. Remove the redundant status-bar segment and duplicate ongoing-compaction text.
- Place SVG chevrons after reasoning/tool titles and before preview summaries; preserve toggle semantics, preview animation, scrolling and independent links.

## Validation
Cover completed/failed/cancelled/skipped events, unmatched failure, unchanged model messages, live/history parity, real Electron compaction timeline after reload, and arrow geometry in both tool and reasoning rows.
