# Proposal
## Why
Generic SVGs do not identify real desktop apps. The flag shortcut is unclear and the empty pinned area has no discoverable add action.
## What Changes
- Extract icons from registered protocol handlers or explicitly selected local program/icon files, preserving SVG and built-in alternatives.
- Add an explicit pinned-app chooser and use a recognizable pin with named actions.
## Capabilities
### New Capabilities
- `native-app-icons-and-pins`: native icon extraction and direct pinned-app management.
### Modified Capabilities
None.
## Impact
App-link IPC, validated embedded PNG icons, application editor, pinned chooser and regression checks. Existing app/template/link JSON persistence is reused.
