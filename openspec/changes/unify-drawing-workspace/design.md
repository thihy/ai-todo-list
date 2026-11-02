## Context
DocumentsView already embeds the shared ExcalidrawEditor. Main-process DrawingCanvasHost navigation currently bypasses this workspace. App owns selected document tabs and fullscreen state.

## Decisions
- Use `#/todo/<id>?drawing=<encoded opaque drawingId>` as the canonical workspace link, shared by the main process and router.
- Parse old `/drawing/<drawingId>` links as the same task route and replace their URL without adding a history entry.
- Give an explicit link selection precedence over remembered tabs on opening; persist it with `todo.setSelectedDoc`. Manual selection clears the opening intent so it cannot force the old tab back.
- Keep the existing canvas-ready handshake, actual file storage and normal/fullscreen editor. Remove DrawingPane so a second UI cannot accidentally return.
- Key task editors by task identity to prevent stale document lists from selecting a previous task's tab during navigation.
- Apply a fixed network allowlist before windows start: Chromium session request/navigation guards, Node fetch/TCP/DNS/UDP restrictions, and no unrestricted shell fallback. Local service redirects fail closed. Remove external fonts and updater dependency; retain disabled updater IPC for old callers.
- Customize the Excalidraw menu with local actions. Hide online catalog/publishing links and replace the empty-library online hint while retaining local library import/export.

## Risks / Trade-offs
- Asynchronous document scans could race tab selection: verify cold entry, cross-task activation and newly created drawing activation in real Electron.
- Existing links without a drawing ID open the task workspace using its remembered/default tab.
- No storage migration or new drawing records are required. The release includes the already implemented drawing layout, skill and undo improvements.
