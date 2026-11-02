## Why
AI canvas activation still opens a legacy standalone page while manual drawing clicks use the task document workspace. Users see different navigation and can select a different drawing by mistake.

## What Changes
- Route AI activation and legacy drawing links to the current task workspace.
- Select and persist the exact requested drawing tab, preserving manual tab switching and fullscreen behavior.
- Remove the standalone drawing page and validate the packaged Windows release.
- Enforce the requested loopback-only network policy and remove online update, catalog, font and social connections.

## Capabilities
### New Capabilities
- `unified-drawing-workspace`: one editing surface for manual, AI and bookmarked drawing entry points.
- `loopback-only-network`: only local AI/MCP and bundled resources may communicate; external access is blocked in all permission presets.
### Modified Capabilities
None.

## Impact
Renderer routing and App tab state, main drawing navigation, drawing regression tests, and Windows rc22 release. Existing task directories and drawing IDs remain authoritative.
