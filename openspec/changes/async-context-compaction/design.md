## Decisions
- Disable SDK blocking automatic compaction and own a per-session background summary coordinator.
- Capture immutable native messages and branch entry IDs before E. Summarization uses an independent model request with cancellation and no tools.
- Never change the live transcript during an active loop. At the next user-turn boundary validate prefix ancestry, append a native compaction checkpoint retaining the first suffix entry, then rebuild agent context.
- Persist checkpoints through SessionManager; original JSONL messages remain available to history. Failed, cancelled, stale or non-reducing summaries never replace context. Deduplicate requests by prefix boundary and model.
- Send separate context events and include context snapshots in execution polling; background summarization does not count as agent busy and does not pause chat/queues. Display metrics in the global status bar, following the active AI conversation; average output speed uses actual output-token usage divided by request duration.
- Reasoning uses shared SVG icons with the chevron at the far right, and a moving highlight across live collapsed text.
## Validation
Use controlled deferred summaries and real SDK request capture to prove ABCDE remains unchanged, ready summaries wait for the next user turn, and FEG retains tool pairs. Cover 80%, failure, stale branch, deletion, persistence and footer status.
