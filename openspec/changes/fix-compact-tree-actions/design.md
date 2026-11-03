## Context

Compact/card modes share TaskRow, StatusSelect and the existing inline subtask creation callbacks. Fix the layout rather than introducing another task implementation.

## Decisions

- Disable inline-size containment only on the compact metadata line so its flex item can measure its action content.
- Use visibility/opacity for compact action reveal to reserve width and prevent title movement; reveal on hover, focus, selection and active creation.
- Render an aria-hidden placeholder when no expand button exists. Hide it in card mode; use the same fixed 16px slot in compact mode.
- Keep the original SVG icons and task mutation paths. Validate actual bounding boxes and database parent associations in Electron.
- Use a read-only input while a child is saving rather than disabling it, preserving focus without forcing it back after the user moves elsewhere. Ignore Enter during the pending submission.

## Risks

Actions occupy a fixed small strip in compact mode, so long titles truncate slightly sooner. Reserving width avoids layout jumps and keeps actions clickable in narrow rows.
