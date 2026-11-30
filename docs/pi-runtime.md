# Pi SDK runtime

The application uses `@earendil-works/pi-coding-agent` 0.85.1 for production
chat, sessions, persistence, compaction, skills and native filesystem/shell
tools. `src/main/ai/runtime.ts` exposes the application interface;
`sdk-runtime.ts` implements it. No external harness container is started.

## Application boundaries

- `sdk-session.ts` supplies the explicit endpoint, credentials, model,
  resource loader and session manager. Native provider credentials are not
  discovered from the user's unrelated CLI configuration.
- `sdk-domain-tools.ts` adapts the application's task, document, drawing,
  attachment and automation operations into SDK custom tools.
- `sdk-drawing-tools.ts` connects to the live drawing tools through the
  official MCP client and the authenticated loopback server
  (`src/main/drawing/mcp-server.ts`). Canvas snapshots never enter
  conversation history. Read-only policy, native actions, annotation queues
  and text-only image diagnostics remain supported.
- `interactions.ts` owns Electron approval and question requests, including
  cancellation, timeouts and per-conversation cleanup.
- `sdk-tools.ts` supplies Pi's filesystem, search and platform shell tools.
  Host path checks and approval policy run before execution.
- `resources/ai/system-prompt.md` owns task-creation and intent-triage rules.
- `src/renderer/ai` projects streamed messages and tool results;
  `components/ai-ui` owns React primitives and the Markdown renderer.
- `web-tools.ts` supplies public webpage retrieval. Search requires a
  separately configured provider; unavailable search returns an explicit
  error, never fabricated results.
- The assistant's `todo_write` checklist is a custom SDK session entry and
  never creates a user-owned task.
- Auto reviews blocked tool calls with the configured Pi model. Invalid or
  unavailable reviews require manual approval; hard filesystem policy still
  applies. Rejected actions cannot silently retry, and review tokens are counted.
- `sdk-background-tools.ts` wraps Pi's native shell with conversation-owned
  jobs. Incremental output is bounded; stop, deletion and shutdown await native
  process cleanup, including descendants. Execution IPC reports actual job state.

## Storage

SDK JSONL sessions live in
`<workspace>/conversations/<base64url-conversation-id>/sessions/`. The SDK
session manager owns message and compaction entries; `conversation.json` in
the same directory holds the sidebar metadata. 2.0 reads no legacy session
directory — there is no import or merge path, and corrupt or unsupported
logs fail without replacing history with an empty session. Original logs are
retained until explicit conversation deletion.

Canvas PNG images use application-owned content-addressed storage with
integrity verification. Ordinary file/image reads use Pi native tools. Local
slash-command messages also persist before the first model request; skills use
the SDK resource loader.

The SDK's own agent directory is `<workspace>/.agent` — it holds internal
SDK state, not conversation content. Conversation records and images stay
under `<workspace>/conversations/` and `<workspace>/images/`.

## Validation

The unit suite covers tool schemas, task intent, authorization rejection,
cancellation, image capability, skill discovery and installation, Markdown,
tool-result inspection and session persistence. Electron execution-state
coverage verifies reload during an active request and real PowerShell
execution followed by restored tool history.

Local protocol fixtures verify integration without paid provider calls.
They do not prove compatibility with every remote model.

On 2026-10-31 the independently exported Git staging snapshot passed typecheck,
production build, 837 unit tests (4 skipped) and 21 Electron application
regressions (1 existing placeholder skipped). The Windows unpacked executable
passed four additional lifecycle/history/command scenarios with real MXC shell
execution. Live-provider suites requiring API credentials were not run.

## Workspace configuration

Workspace configuration uses `aiWorkspaceDir`. New installations use
`ai-workspace` under the data directory; an explicitly configured path wins.
The effective association stays stable within a running settings instance.
Composer attachments and content-addressed images use the same root. 2.0
reads no legacy workspace directory or key — the earlier rename/merge
migration is gone along with the 1.x upgrade path.

## Windows shell containment

`windows-shell.ts` implements Pi's `PowerShellOperations` with
`@microsoft/mxc-sdk/v1` 1.0.1. Sandboxed presets require native ProcessContainer
(`base-container`) and probe the actual request. Unsupported hosts return
an error; there is no automatic unrestricted fallback. Only the explicitly
selected full-access preset uses Pi's local shell operations.

The shell can read every local drive the current Windows user can access.
Writes are limited to the workspace according to its current conversation
preset, configured read-write directories and a private temporary directory.
Network access is denied. Provider credentials are excluded from its
environment. PowerShell requires Win32k (`ui.disable=false`); clipboard and
input injection remain disabled.

Electron 44.10.1 provides Node 24.22.1, satisfying the SDK's Windows native
stdio requirement (24.21+). The MXC DLL/executable resources are packaged
from `node_modules/@microsoft/mxc-sdk/bin/x64` to `ai/mxc/x64` outside
`app.asar`; `configured-sandbox.ts` points the native binary directory there
when the app is packaged.

`tests/unit/windows-shell.spec.ts` launches `resources/probe-mxc.ts` in the
actual Electron runtime. It checks real outside-file reads and write denial,
workspace writes, read-only changes, Unicode, exit 7, timeout, cancellation,
loopback network denial, detached descendant cleanup and temporary-directory cleanup. Unsupported hosts
are reported as skipped rather than claiming containment was verified.

The execution-state Electron integration test also runs against
`dist/win-unpacked/AI待办.exe` using `TODO_LIST_E2E_EXECUTABLE`. It verifies
the packaged application can initialize the SDK, request shell approval,
execute PowerShell through MXC and restore its real output and exit code.
