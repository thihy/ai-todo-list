## Why
Built-in reversible drawing operations were classified as unknown destructive tools, causing approval failures. Coordinate strings also led to repeated schema failures without correcting the actual type.
## What Changes
- Execute the explicit allowlist of internal drawing MCP tools without workspace approvals.
- Retain parameter, revision, authentication, offline and native undo protections.
- Add decimal JSON-number examples to schemas, descriptions and the drawing skill.
## Capabilities
### New Capabilities
- `trusted-drawing-operations`: internal canvas tool permissions and parameter guidance.
### Modified Capabilities
None.
## Impact
Shared tool classification, SDK authorization/bridge, drawing MCP schema and shipped SKILL. External tools, shell/filesystem operations and unknown future tools keep their existing policies.
