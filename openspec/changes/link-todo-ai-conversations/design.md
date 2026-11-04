## Decisions

Persist the association by todo ID in SQLite and resolve it transactionally using the existing conversation creation channel. Keep linked conversations outside ordinary conversation retention. Permanent task deletion detaches the chat without deleting its history.

The toolbar preference is local and defaults to off. A manual chat switch applies until the task selection changes. Discard stale lookup results and prevent sending to the previous chat while a lookup is pending.
