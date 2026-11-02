## Why

Complex diagrams currently become disconnected horizontal chains or direct arrows through nodes. AI batches also bypass native undo, while ambiguous permission errors encourage repeated attempts.

## What Changes

- Default topology-based layout with orthogonal routes and labels; preserve explicit grid layout.
- Capture AI batches in native undo history without confirmation for keyboard undo/redo.
- Clarify skill execution, verification and stopping rules; preserve approval outcome distinctions.

## Capabilities

### New Capabilities
- `complex-drawing-layout`: Connected graphs with branches, joins, cycles and native undo.

### Modified Capabilities
None.

## Impact

Drawing semantic tool, renderer batch and MCP engine, built-in drawing skill and PI approval messages. Adds elkjs. Storage format and permission policy are preserved.
