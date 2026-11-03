## Why
The composer exposes an unwanted send-mode selector, the queue mixes text glyphs with inconsistent actions, and an empty streaming response is mislabeled as thinking.
## What Changes
- Remove the composer send-mode selector while preserving configured shortcuts.
- Use shared SVG actions and compact, accessible queue layout.
- Display waiting until content arrives; show reasoning activity only when actual reasoning events support it; show background status only for real jobs/stopping.
## Capabilities
### New Capabilities
- `assistant-queue-status`: clear queue controls and evidence-based response status.
### Modified Capabilities
None.
## Impact
Composer and queue presentation, Pi reasoning-end translation and renderer stream projection. Queue ordering and AI permissions remain unchanged.
