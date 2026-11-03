## Context

The shell adapter uses MXC and is independent of Pi's maintained shell tool schema. Main and renderer networking are separately restricted. Automation uses the same runtime as chat but has no foreground owner to answer prompts.

## Decisions

- Store shellExecutionMode as sandbox/direct, validate new writes and default legacy values to sandbox. Resolve it for each command; never fall back automatically.
- MXC exposes baseContainerSupportsEnumeratePaths in a no-request probe. Include enumeration-only drive access only when this flag is true; still probe the final request and require the original base-container isolation tier, read/write allowlists and network denial.
- Direct mode spawns an absolute detected PowerShell executable with encoded commands, hidden window, Unicode output and whole-process-tree cancellation. Deny direct commands under the read-only preset because unrestricted child processes cannot enforce a read-only filesystem. Existing tool approval remains in force.
- The user explicitly permits direct child processes to use system network permissions. Keep application network guards unchanged and explain the distinction in settings and documentation.
- Split scheduler dispatch from settlement. Persist a running receipt before starting work, return it promptly over IPC, and broadcast final outcomes. Preserve the awaited run method for internal tests/scheduling and overlap prevention.
- Mark automation execution internally in askAi, not via renderer-supplied flags. Use Pi's native before_agent_start extension to add execution context only to that run. Interactive chat remains unchanged.
- Unattended question/approval requests fail promptly with an actionable error rather than waiting for an invisible interaction timeout. Record that failure in the automation result even if the model subsequently replies with prose.

## Risks / Trade-offs

Direct mode gives child commands current-user access, including network and host files; this is deliberate and isolated to the selected backend. Sandbox support still depends on Windows capabilities and is tested with a host capability probe. No undocumented security fallback is added.
