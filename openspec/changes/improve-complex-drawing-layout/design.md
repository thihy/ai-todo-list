## Approach

Use ELK layered layout in the main process. The model supplies shape/text and topology, not coordinates. Auto layout assigns orthogonal routes and separately placed, grouped edge labels. Explicit grid mode retains the existing renderer contract. Each append is shifted below occupied bounds when needed, preserving existing elements.

Renderer AI batches use CaptureUpdateAction.IMMEDIATELY; scene initialization and temporary selection changes remain outside history. Direct keyboard undo/redo is native and does not invoke approval. MCP modifications retain version checks, persistence acknowledgements and permission gates.

The skill distinguishes semantic subgraph creation from editing existing elements, bounds evidence-driven recovery, and stops on rejected/cancelled/unavailable approval. Runtime error messages preserve these outcomes rather than calling every failure a user rejection.

## Validation

Use a connected 25-node/33-edge project interaction graph with decisions, merges and feedback. Assert non-overlapping boxes, orthogonal segments, obstacle clearance and label placement; render through real Excalidraw and verify keyboard undo/redo persists without a modal. Test old grid mode and application prompt contracts.
