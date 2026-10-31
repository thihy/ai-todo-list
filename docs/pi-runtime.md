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
- `sdk-drawing-tools.ts` discovers the rc20 live drawing tools through the
  official MCP client and the authenticated loopback server. Pi's context hook
  refreshes a pinned editor before each model step using ephemeral messages;
  canvas snapshots never enter conversation history. Read-only policy, native
  actions, annotation queues and text-only image diagnostics remain supported.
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

SDK JSONL sessions live in `pi-sdk/sessions/<base64url-conversation-id>`
adjacent to the configured task-attachment directory. The SDK session
manager owns message and compaction entries. Earlier application Pi JSON
transcripts and former v0–v3 JSONL transcripts are imported once, including
concatenated Zstandard frames. Original logs and attachment references are
retained until explicit conversation deletion. Existing native history is
merged with a backup, and corrupt or unsupported logs fail without replacing
history with an empty session. Orphan logs restore their original sidebar IDs.

Canvas PNG images use application-owned content-addressed storage with
integrity verification, including former content-addressed attachments.
Ordinary file/image reads use Pi native tools. Local slash-command messages
also persist before the first model request; skills use the SDK resource loader.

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

## Existing installation compatibility

Workspace configuration now uses `aiWorkspaceDir`. Existing installations
adopt the former configured directory or existing `dsh_workspace` in place;
new installations use `ai-workspace`. The effective association stays stable
within a running settings instance. Composer attachments use the same root.
The former key/directory literals are retained solely to read existing user
data; no former runtime or package is loaded.

## Windows shell containment

`windows-shell.ts` implements Pi's `PowerShellOperations` with
`@microsoft/mxc-sdk/v1` 1.0.1. Sandboxed presets require native ProcessContainer
(`base-container`) and probe the actual request. Unsupported hosts return
an error; there is no automatic unrestricted fallback. Only the explicitly
selected full-access preset uses Pi's local shell operations.

The shell gets workspace access according to its current conversation preset,
configured read-only skill/external paths and a private temporary directory.
Network access is denied. Provider credentials are excluded from its
environment. PowerShell requires Win32k (`ui.disable=false`); clipboard and
input injection remain disabled. No entire drive is added to read access.

Electron 44.10.1 provides Node 24.22.1, satisfying the SDK's Windows native
stdio requirement (24.21+). The SDK's DLL/executable resources are copied to
`resources/ai/mxc/x64` outside `app.asar`; SDK deployment environment overrides
point there when packaged.

`tests/unit/windows-shell.spec.ts` launches `resources/probe-mxc.ts` in the
actual Electron runtime. It checks real outside-file read/write denial,
workspace writes, read-only changes, Unicode, exit 7, timeout, cancellation,
loopback network denial, detached descendant cleanup and temporary-directory cleanup. Unsupported hosts
are reported as skipped rather than claiming containment was verified.

The execution-state Electron integration test also runs against
`dist/win-unpacked/AI待办.exe` using `TODO_LIST_E2E_EXECUTABLE`. It verifies
the packaged application can initialize the SDK, request shell approval,
execute PowerShell through MXC and restore its real output and exit code.
