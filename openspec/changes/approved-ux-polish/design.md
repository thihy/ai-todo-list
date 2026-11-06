## Scope

Implement the explicitly approved design scenarios recorded in the review. Title/progress editing is excluded. Existing storage and security semantics are unchanged.

## Approach

Use scoped CSS grid for task resources. Natural wrapping replaces truncated metadata. Security owns an independent scroll body and a non-scrolling footer. Existing directory APIs and strategy values remain authoritative.

Task queries retain cached data on refresh failures and expose errors/retry. Request generations discard stale results. Property menus render outside clipping ancestors and measure trigger/menu bounds for alignment and vertical flipping.

## Verification

Typecheck and build; existing status positioning, sandbox settings, documents and task-tree checks; regressions for stale requests, failed refresh, resource wrapping, fixed footer and menu containment. Use isolated Electron data to inspect actual layout.
