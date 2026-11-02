# Design

## Context

See proposal.md for motivation. The current Todo application uses Pi SDK 0.85.1 through src/main/ai/sdk-session.ts and sdk-runtime.ts. The sibling pet application inspected earlier uses DSH. The reference prototype depends on newer DSH alpha services and deployment-specific GitHub/Feishu behavior. Its domain/ports separation is reusable; its host is not a drop-in dependency.

## Goals / Non-Goals

Goals: independent package consumption, durable coordination, foreground responsiveness, replaceable model/execution adapters, explicit linkage to user tasks.

Non-goals: copying the prototype's entire domain or deployment; adding GitHub/Feishu sources; replacing the application's existing AI entry; publishing to npm as part of implementation. The user's full goal additionally authorizes desktop dialogue integration, as described below.

## Decisions

### Package boundary

Use `packages/pet-agent` as initial source location, with its own package.json, build, type declarations, tests and pack smoke test. This is a source location, not an application dependency: consumers use package exports, never relative imports into the host. No root workspace migration is required initially. A later move to a separate repository must preserve the public API.

Exports: `pet-agent` for contracts and coordination; `pet-agent/storage` for Node durable storage; `pet-agent/pi` for the optional Pi adapter. Pi is a peer dependency for the optional adapter, not imported from the core entry. Verify the first supported SDK against the existing 0.85.1 installation; do not assume compatibility with pi-subagents requiring newer Pi.

### Domain and ownership

Adopt the reference's separation of conversation, authorized work, assignment, input and report. Work owns scope, authorization, conversation links, attempt history and reports. Assignment owns one execution session and an attempt generation. User Todos remain external references resolved through host tools. Neither acceptance of Agent work nor a chat reply implicitly creates a Todo.

The main agent can answer chat directly and request accepted work through package tools. Host policy validates scope and permission before commit; tool execution remains guarded at the executor boundary. For follow-ups, use explicit work linkage or an unambiguous conversation association. Unlike the prototype's whole-thread fan-out, do not broadcast arbitrary desktop chat to every active work item. Ambiguity becomes a question.

### Ports and public API

Inject ConversationRuntime, Executor, Repository, Delivery and AuthorizationPolicy. Public operations cover receive, inspect/list work, answer, cancel, retry, start, close and event subscription. Inputs carry stable message/conversation identifiers and optional work references. Executor operations queue start/deliver/stop and report facts asynchronously. Register per-work host tools through factories; credentials remain host-owned and are not serialized in work records.

The Pi adapter creates distinct main and worker sessions with caller-supplied model configuration, session storage and tool factories. Worker completion returns structured facts to coordination, which queues a main-session notice. Main-session turns are serialized; busy sessions receive queued follow-ups rather than concurrent prompt calls. Worker sessions never block unrelated main chat. Do not promise lifetime memory from context compaction: persist history and work facts, and let runtime adapters own context construction.

### Persistence and delivery

Use a versioned Node storage adapter based on an injected SQLite connection with a documented transaction contract, and an in-memory adapter for deterministic tests. A selected SQLite binding belongs to the consumer, avoiding an Electron ABI dependency in core. Persist work changes, queued effects and outbound receipts atomically. Execute effects after commit, with stable IDs, bounded retries and visible failed delivery. Assume at-least-once delivery; adapters must deduplicate delivery IDs. Do not promise exactly-once external side effects.

At boot, reconcile pending/running attempts through the executor. Recover the same work with a new attempt generation when needed, preserving committed inputs. Old callbacks must match current generation and live authorization. Cancellation commits first, requests executor stop, and suppresses stale publication. Graceful close stops scheduling, checkpoints delivery, terminates adapter-owned work and releases resources.

### Scheduling and visibility

Bound ordinary worker capacity and allow one reserved continuation slot for human input to existing work. Clarification/ready handoffs release capacity; adapters report background work explicitly so an ended model turn does not incorrectly imply idle. Completions wake workers or main through events, not model polling. Keep progress inspectable; notify for deliverables, failures requiring intervention and questions. Host maps events to pet appearance without changing logical agent identity.

## Risks / Trade-offs

- SDK version and extension API drift → pin and verify optional adapter compatibility, keeping core tests runtime-independent.
- SQLite consumer differences → test transactional semantics, migrations and reopen recovery with the chosen Node/Electron bindings before integration.
- Duplicate external execution on crash → stable effect IDs and reconciliation; expose uncertain outcomes instead of blind replay of side effects.
- Prototype deployment assumptions leaking into product → implement contracts from requirements and retain attribution if any source is copied.

## Migration Plan

Deliver the package and deterministic/headless examples, verify packed installation outside this repository, then integrate the desktop host through public package exports as authorized by the full user goal. Existing application conversation storage remains available, and Todo metadata/document storage stay owned by AI待办. Rollback removes the new desktop entry and consumer dependency without migrating user Todo data.

## Desktop integration

Implement a new transparent BrowserWindow and pet.html in AI待办, consuming pet-agent's public exports and importing the existing thihy_ai_pet cat/dog runtime media and graph presenter with a hash manifest. The sibling repository is a reference and remains untouched. Use an independent pet.sqlite for coordination and desktop presentation, and real application conversation rows with SDK JSONL history for model sessions. The optional SDK runtime hooks inject role-specific coordination tools, prompts and worker tool allowlists while preserving existing execution permissions. Built-in AI entry behavior remains unchanged.

The sidebar paw button opens the pet. Click toggles chat; drag moves within a monitor's work area. Expanded chat shows conversation/work tabs, cat/dog selection, live composer, scoped continuation, retry/cancel and approval/question cards. Collapsed mode has a short result/status bubble and alpha-hit-tested click-through. Native resize stays on-screen. Reduced-motion and video failure fall back to static imagery. User-visible results persist before optional insertion into main-session model context.

Default worker tools cover reading and reference retrieval; requested extra tools are checked against a host list and remain subject to existing tool approvals. The main session avoids shell waits, offloading long work. The headless package has no renderer imports. Development uses a local link package whose declarations/build are generated before host build and typecheck; packaged consumption uses its own exports.
