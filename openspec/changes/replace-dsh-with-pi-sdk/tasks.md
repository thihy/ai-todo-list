## Pi migration

- [x] Replace agent loop, sessions, model adapter and domain tools with Pi SDK.
- [x] Replace DSH UI package dependencies with application React components.
- [x] Remove DSH packages and patches from dependency resolution.
- [x] Remove remaining dead DSH compatibility code and migrate settings names.
- [x] Verify detached-job behavior and conversation lifecycle parity.

## Windows containment

- [x] Verify MXC package, runtime requirements and local native capability.
- [x] Update Electron within major 44 for supported Node stdio.
- [x] Connect Pi PowerShell operations to MXC native ProcessContainer.
- [x] Replace experimental C# runner with maintained SDK implementation.
- [x] Verify real filesystem denial, read-only policy, network denial, output, timeout and cancellation.
- [x] Configure native binary deployment outside app.asar.
- [x] Verify Windows packaged execution through real Pi/MXC PowerShell and restored history.
- [x] Complete final application regression checks after the remaining migration audit.

## Verification record (2026-10-31)

- Independently exported staged snapshot: typecheck and production build passed;
  837 unit tests passed, 4 skipped. The working tree including pre-existing
  compact-window changes passed 838 unit tests, 4 skipped.
- Staged snapshot Electron regressions: 21 passed across application and
  compact-window suites; 1 existing placeholder skipped. Covers tasks, document
  refresh/import, drawings, automations, notifications, history and lifecycle.
- Windows unpacked application built with Electron 44.10.1. Four packaged
  Electron scenarios passed, including actual Pi/MXC execution, Auto approval,
  background stop/deletion/shutdown, steering and former-log restoration.
- Real MXC probe passed filesystem/read-only/network denial, exit status,
  timeout, cancellation, detached descendant termination and temp cleanup.
- Strict OpenSpec validation passed. Paid/live-provider suites were not run;
  model integration used deterministic local protocol servers.

## Integration with main rc20 (2026-11-01)

- [x] Commit the remaining compact-window work and reconcile with main's newer
  native menus, independent progress editor and queued annotation admission.
- [x] Retain main's live drawing MCP, native actions and batch annotations using
  Pi tools and the official MCP client, with ephemeral per-step canvas context.
- [x] Preserve structured conflict errors, image/text fallback, read-only denial,
  operation deduplication, manual-edit detection and the existing drawing store.
- [x] Verify typecheck, build, 874 unit tests (4 skipped) and 28 deterministic
  Electron cases, including the focused MCP rerun after error/selection fixes.
