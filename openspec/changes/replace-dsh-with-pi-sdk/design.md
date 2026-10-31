## Context

Pi owns model execution, tools and JSONL sessions. Application services own
todo data, document storage, permissions, questions and Electron projections.
Windows shell execution needs an OS boundary in addition to tool approval.

## Decisions

- Use `@earendil-works/pi-coding-agent` with explicit model configuration;
  adapt existing domain tools without changing task-directory invariants.
- Use `@microsoft/mxc-sdk/v1` 1.0.1 through `PowerShellOperations`. Maintain
  Pi's native tool schemas, streaming/truncation and result handling.
- Require native ProcessContainer (`base-container`) for sandboxed shell
  execution. Probe the actual request. Unsupported hosts fail explicitly;
  they never automatically execute without containment.
- Deny networking and outside-file access by default. Grant workspace writes
  only outside read-only mode. Use a separate private temporary directory.
- PowerShell needs `ui.disable=false` for Win32k initialization; clipboard,
  input injection and container desktop restrictions remain configured.
- Pass only essential OS environment variables; never propagate provider
  credentials. Read-only tool/skill access uses application-configured paths.
- An explicitly selected full-access preset uses Pi's local shell backend.
- Electron 44.10.1 provides Node 24.22.1. Node SDK Windows stdio requires
  Node 24.21+. Native binaries are copied outside `app.asar` and resolved via
  the SDK's `MXC_FFI_DIR` / `MXC_BIN_DIR` deployment overrides.
- Drop the experimental application C# restricted-token runner in favor of
  the maintained Microsoft implementation.

## Validation

Run the production shell adapter inside Electron, checking workspace writes,
outside reads/writes, live read-only changes, Unicode, nonzero exits,
timeout, cancellation, network denial and temporary-directory cleanup.
Also run application unit tests, typecheck, build and Electron integration.

## Migration compatibility

Runtime compatibility helpers and duplicate agent-loop implementations have
been removed. Workspace settings adopt existing user directories in place.
Detached jobs use an application registry around native Pi execution. Legacy
history is imported without loading former packages. Existing user data and
unrelated dirty-worktree changes are preserved.

## Background jobs and lifecycle parity

The former shell tool supported `run_in_background`; its job tools were
`job_list`, `job_output` (`job_id`, optional `wait`) and `job_kill` (`job_id`).
Pi's maintained foreground shell tool does not expose detached execution.
The application wraps that native tool with a conversation-owned job
registry. Execution continues through the same Pi/MXC operations; detached
jobs use their own AbortController after the starting tool call returns.

Jobs must expose actual running/stopping/settled status, bounded incremental
output, ownership checks and completion notifications. Stop, conversation
deletion and runtime disposal must abort and await the associated jobs.
The execution-state IPC must report live jobs instead of a constant empty
array. Test ownership isolation, unread output, nonzero exit, cancellation
settlement and real native PowerShell background execution.

The session regression coverage verifies local slash-command history,
unknown-command errors, native skill-command streaming, abort/steer behavior and full SDK JSONL
session reopen. Do not mark final migration complete merely because the
foreground command path works.

The former application stored user conversations under `<dataDir>/dsh-sessions`.
The reader imports v0–v3 JSONL, packed chunk records and concatenated Zstandard
frames, as well as intermediate Pi JSON transcripts. Native JSONL publication
is atomic; existing native history is merged with a backup. Corrupt/future
logs fail explicitly. Source logs and image references survive until explicit
conversation deletion. Orphan discovery restores actual original IDs.

Auto approval uses the configured Pi model for bounded allow/ask/deny review.
Unavailable or malformed decisions require manual approval. Standing path
policy runs first; rejected actions are remembered for the current invocation.
Reviewer token usage is included in conversation totals.
