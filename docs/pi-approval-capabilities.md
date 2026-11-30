# Approval capabilities

Verified against the current implementation in `src/main/ai/`.

## Outcomes

- `src/main/ai/interactions.ts` owns the human-in-the-loop channels:
  `handleUserApprovalRequest()` resolves to one of
  `allowed-once` / `rejected` / `cancelled` / `unavailable`.
  The renderer answers through `ai.userApproval.answer` with
  `allow-once` or `reject`.
- `cancelled` means the request was abandoned (conversation torn down,
  turn aborted); `unavailable` means the request timed out or the UI
  could not be reached. Neither is a rejection.
- `src/main/ai/approval-outcome.ts` keeps transport failures distinct
  from an explicit user decision and tells the model to stop the write
  intent rather than retry with a smaller payload or another tool.
- Requests carry tool identity, a reason and a preview; the full tool
  arguments stay in the main process.

## Pre-execution policy

- `src/main/ai/runtime.ts` implements `handlePreExecute()`, the
  host-side gate every tool call passes through.
- Workspace mutation is denied unconditionally, before any preset or
  sandbox setting can widen it: attempts to rewrite `settings.json` /
  `config.json`, to write into the data directory or the AI workspace
  are rejected (`WORKSPACE_MUTATION_DENY_REASON`).
- Writing into `<workspace>/conversations/` is denied as well — the
  assistant may read its own history but must not rewrite the
  conversation timeline.
- Read-class tools (`read`, `read_image`, `grep`, `glob`, `find`, `ls`)
  can read any path available to the operating-system user. Workspace
  containment applies to writes, not reads.
- Write-class and shell tools (`write`, `edit`, `bash`, `pwsh`,
  `skill_install`, `automation_remove`) go through
  `decideMutatingToolGate()`: the `auto` preset passes them through,
  every other preset forces an ask.
- Unknown tools fall into the conservative `block` tier
  (`src/shared/permission-tiers.ts`, `tierFor()`).

## Auto review

- `src/main/ai/auto-review.ts` reviews a proposed tool call with the
  configured Pi model and returns `allow` / `ask` / `deny` plus a
  short reason.
- The review is a fallback path, not a policy: invalid JSON, a
  non-conforming decision, a timeout or an unavailable service all
  degrade to `ask`. Only the model can return `deny`; it can never
  widen the standing filesystem or network policy.
- Review tokens are counted and reported with the turn.

## Permission presets

- The conversation preset (`auto` / `read-only` / `workspace-write` /
  `danger-full-access`) is owned by the application and applied
  per-call; `read-only` refuses writes, and `danger-full-access` is
  the only preset that skips the outside-workspace write check.
- Sandbox execution is a separate axis from approval: with the sandbox
  enabled the shell runs under the MXC container with network access
  denied, all locally accessible files readable, and writes restricted
  to the workspace plus configured writable directories, regardless of
  who approved the call.

## Legacy grants

The application's legacy tool-name grants are disabled: existing
`aiGrantedTools` and session entries are ignored by approval dispatch,
and the `ai.userApproval.grantAlways` / `ai.userApproval.grantSession`
IPC endpoints reject requests (`tool_grants_disabled`). Settings may
still display old entries for cleanup, but they no longer authorize
execution. The approval UI offers only the current request.

Sources: `src/main/ai/interactions.ts`, `src/main/ai/runtime.ts`,
`src/main/ai/auto-review.ts`, `src/main/ai/approval-outcome.ts`,
`src/main/ai/windows-shell.ts`, `src/shared/permission-tiers.ts`.
