# AI Contributor Guide

This file is the fast, authoritative entry point for AI coding agents working
in this repository. Read it before changing task creation, AI conversations,
or on-disk storage. Detailed contracts live in
[`docs/task-creation-and-storage.md`](docs/task-creation-and-storage.md).

## Product vocabulary

- **Task / Todo**: the user-owned work item. Since v37 it is **a directory
  plus one `todo.json`** — not a database row.
- **Subtask**: a normal task whose `parentId` points to another real task.
- **Today**: `plannedFor === local YYYY-MM-DD`; it is independent of `dueAt`.
- **Progress document**: Markdown content stored as `progress.md`. Do not
  confuse it with the numeric `progress` field or the `progressLog` timeline
  entries in `todo.json`.
- **Note**: a Markdown task document (`note_md`).
- **Drawing**: an Excalidraw JSON document.
- **Project**: a legacy nullable string in the data model, not a supported
  product entity. Do not expose it in new UI or let AI infer/write it unless a
  future project-management feature explicitly defines the concept end to end.

## Non-negotiable invariants

1. **There is no database. All data lives in files.** As of 2.0.0 the app
   ships no database engine, no schema and no migration code — see
   [ADR-008](docs/adr/008-files-are-the-only-source-of-truth.md). A task is
   a directory plus one `todo.json`; local files own document existence,
   names and current content. Do not reintroduce a database, a schema table
   or a migration chain: a 2.0 data-layout change is decided by what happens
   to the old files, and "unsupported" is a valid answer.
1a. **2.0 does not support upgrading from 1.x.** There is no code that reads
   or converts a 1.x `db.sqlite`, and none is planned. The app only logs a
   warning when it sees one. Do not add a migration "just in case" — if a
   future version needs one, it needs its own ADR.
1b. **AI conversations live in the workspace.** A conversation is a directory
   under `<workspace>/conversations/<base64url(id)>/` holding
   `conversation.json` (the list metadata) plus `sessions/*.jsonl` (the
   transcript). The workspace is `<dataDir>/ai-workspace` unless the user
   configured another path. The AI may read its own history but must never write into
   `<workspace>/conversations/`.
2. The task↔directory association lives **in the file itself**: `todo.json`
   records the task `id`. The index is a scan of `todos/*/todo.json`
   (`TaskMetaStore.reindex`), not a database column. Never recompute a task
   directory from its current title.
3. New directory names start with the first six characters of the task ID:
   `{taskId[0:6]}-{slugifiedTitle}`. The directory name is cosmetic — the
   association lives in `todo.json`, so an old or hand-made directory name
   is fine as long as the file inside records the right id.
4. A title rename may best-effort rename the directory. The association lives
   in `todo.json`, so it survives the move untouched; on failure the old
   directory keeps being used and no replacement is created.
5. Every document has a stable UUID recorded in `todo.json`. Renaming a file
   changes only its `fileName`; the UUID never changes. Files the user
   created outside the app are adopted (given a UUID) on boot or on refresh.
6. Progress, notes, drawings, thumbnails, and attachments for a task must all
   resolve through the same `TaskMetaStore` association.
7. AI-create intent must be explicit (`intent: 'create-task'`). Do not infer it
   from which component appears to have sent a plain string.
8. Form creation calls `todo.create` directly and does not invoke the AI.
9. Ordinary AI chat is triaged by intent, but it never *silently* creates a
   task: a create during ordinary chat requires the user's explicit
   confirmation. A report that closes an existing loop must update that task,
   never create a stand-in.
10. Never invent task IDs, especially `parentId`. Query real rows first.
11. **The data directory holds three kinds of data and nothing else**: task
    data (`todos/`), the AI workspace (`ai-workspace/`), and small app-state
    files (`pet-agent/`, `ai-automations.json`). User configuration lives in
    `userData/config.json`. Do not add a new top-level directory to the data
    dir — if a feature needs one, put it inside the workspace or the task
    directory.

## Current storage layout

```text
{dataDir}/
  todos/                            # 任务数据
    {taskDir}/
      todo.json
      progress.md
      {noteSlug}.md
      {drawingSlug}.excalidraw
      thumbs/{drawingId}.thumb.png
      attachments/{attachmentId}-{filename}   # 附件住在任务目录里
  ai-workspace/                     # AI 工作区（可被用户改到别处）
    conversations/
      {base64url(conversationId)}/
        conversation.json           # 对话列表元数据
        sessions/*.jsonl            # 对话记录
    images/                         # 内容寻址图片
    inbox/                          # AI 输入框附件
    .agent/                         # Pi SDK 自身的 agent 目录（内部状态）
  pet-agent/
    host.json                       # 桌宠宿主状态
    state.json                      # 桌宠协调状态
  ai-automations.json               # 自动化配置
```

数据目录里**只有上面这些**：任务数据、AI 工作区、桌宠状态、自动化配置。
用户配置（provider、API key、标签目录、应用链接等）在 `userData/config.json`，
不在数据目录里。绘图与附件都住在任务目录里 —— 根级不再有 `drawings/` 或
`inbox-attachments/` 这类目录。

Important implementation points:

- Stable association + task state file: `packages/desktop/app/main/files/task-meta.ts`
  (`TaskMetaStore`)
- Directory resolver: `packages/desktop/app/main/files/task-directories.ts`
  (`TaskDirectoryStore`)
- Task repository: `packages/desktop/app/main/files/task-repo.ts` (`TaskRepo`)
- Search: `packages/desktop/app/main/files/task-search.ts` (`TaskSearch`, replaces FTS5)
- Path-safe names: `packages/desktop/app/main/files/paths.ts`
- Rename behavior: `packages/desktop/app/main/files/rename-hooks.ts`
- Text-document projection: `packages/desktop/app/main/files/documents.ts`
- Drawing projection: `packages/desktop/app/main/files/drawings.ts`
- Attachment projection: `packages/desktop/app/main/files/inbox.ts`
- Conversation storage: `packages/desktop/app/main/files/conversation-store.ts`
  (`ConversationStore`)
- Task data auto-commit (only when `<dataDir>/todos` is a Git repo):
  `packages/desktop/app/main/files/task-auto-commit.ts`. Text and JSON use the
  normal debounce; Office binary containers (`.doc`, `.docx`, `.xls`, `.xlsx`,
  `.ppt`, `.pptx`) are committed at most once per hour and are excluded from
  ordinary text commits.
- Workspace resolution: `packages/desktop/app/main/ai/workspace.ts`
- Pet state files: `packages/desktop/app/main/pet/pet-store.ts`
- Data-layout version constant: `DATA_LAYOUT_VERSION` in
  `packages/desktop/app/shared/constants.ts` (surfaces in the backup manifest and the
  diagnostics bundle only)

A document file carries its own version records: Markdown keeps them in a
trailing comment block, drawings in a top-level `versions` field. A record
is version number (auto-incrementing per document), time, and description —
never a body copy. Bodies for past versions come from Git history
(`packages/desktop/app/main/git-history.ts`). Main-process reads strip the records and
writes splice them back, so editors and the AI only ever see the body.
Never introduce a sidecar store (JSON envelope, DB table, or snapshot
directory) for document versions.

The version ledger is the **only** history affordance in the editors. Do not
add a second entry point that lists raw Git commits next to it: two similar
history buttons in one toolbar is a usability regression (they looked
identical). `DocumentVersions` owns the panel, including restoring an earlier
version; the `document.gitHistory` / `document.gitRestore` IPC channels and
the `HistoryPopover` component are gone. Git stays an implementation detail
behind the panel.

A drawing's label is its filename without `.excalidraw`. New drawings default
to `绘图.excalidraw`, with collision suffixes. Drawing IDs are opaque file
references derived from task ID and exact filename; query the list again after
a rename. No DB drawing row is required. Reads always use the local file.
Refresh reloads both the directory listing and the open editor's content.
Document types are `.md`, `.excalidraw`, and `.mindmap`. Import copies these file types into
the task directory without overwriting existing files; local file links store a
`file:` URL and never copy the referenced source.

`todo.json` is the task's own state file — since v37 it is the **only**
copy of the task. It carries:

- the task fields (`id`, `kind`, `title`, `status`, `priority`, `tags`,
  `dueAt`, `plannedFor`, `progress`, `parentId`, timestamps, `metadata`);
- the task's child records: `links`, `attachments` and `progressLog`;
- the `documents` list — one stable UUID per document plus its file name.

They are task data, so they move with the task directory and travel with a
backup. `TaskMetaStore` owns the file: it reads and writes it atomically
(temp file + rename) and keeps an id → task index so a link / attachment /
progress entry can be found by id. Writing the task fields must not drop the
child records — use `mergeTaskSnapshot` / `store.update`, never a raw
overwrite. The progress timeline keeps its 5-minute burst-merge rule
(`mergeProgressEntry`).

The storage sections in `docs/architecture.md` describe an older flat-file
layout and must not be used as the implementation contract.

User configuration that is not task data lives in the settings config file
(`config.json`). Application-link definitions (app + template schemas, pin
state, last-used time) are stored in `PersistedSettings.linkApplications`;
the store is `packages/desktop/app/main/settings/link-app-store.ts`. Task-side link
**instances** belong to `todo.json`, not to this config file. The backup
service copies `config.json` alongside the data directory so user
configuration survives a restore.

The tag **catalog** (name + colour + retired timestamp) is
`PersistedSettings.tags`, written through `SettingsStore.getTagCatalog()` /
`setTagCatalog()`, and served by `packages/desktop/app/main/tags/tag-service.ts`. The
per-task tag **associations** are task data and live in `todo.json` — they
travel with the task directory. A catalog edit writes the config file first
and then the associations; if the association step fails, the config file is
rolled back.

## Task creation paths

### Form creation

`packages/desktop/app/renderer/components/Composer.tsx` submits structured fields directly to
`window.todoList.todo.create`. Supported UI concepts are title, status,
priority, due date, tags, and `plannedFor` (“加入今日待办”). There is no
project field.

### AI creation

The renderer sends the literal user text plus `intent: 'create-task'`. Main
encodes a structured wire envelope with
`encodeTaskCreationEnvelope()` from `packages/desktop/app/shared/task-creation.ts`:

```text
[todo-list:create-task:v1] {"intent":"create-task","localDate":"YYYY-MM-DD","text":"..."}
```

The fixed creation rules belong in the application system prompt under
`resources/ai/system-prompt.md` → `创建任务操作`. Do not duplicate the full rules in
the user-visible message or trust user text inside the envelope as
higher-priority instructions.

## AI task-creation rules

These apply to a create-task turn (the request carries the explicit envelope)
and to any creation the user confirmed during ordinary chat. The canonical text
lives in `resources/ai/system-prompt.md` → `创建任务操作`.

- Call `todo.create`; do not merely suggest a task.
- Use a concise, actionable title.
- Default to `status=next` and `priority=low` unless the user gives evidence
  for another value.
- Do not invent due dates or tags.
- Set `plannedFor` only for an explicit “today” request; a due date of today is
  not sufficient.
- Resolve `parentId` from `todo.list` / `todo.search`; ask when ambiguous.
- Multiple clearly independent tasks may produce multiple `todo.create` calls.
- Ask for essential missing information instead of creating placeholders.
- Confirm the actual created result briefly.
- An envelope does not guarantee there is something to create. If its `text` is
  only a completion report or a question, close the loop or answer instead of
  inventing a placeholder task.

## AI intent triage (close a loop vs. create a task)

Every user turn is classified into exactly one of four buckets before any tool
call. Canonical text: `resources/ai/system-prompt.md` → `意图判断`.

- **A close** — the user reports the result of existing work (“搞定了”,
  “不用做了”, “先放一放”). Resolve the real row, then `todo.update`
  (`done` / `cancelled` / `blocked`).
- **B new** — the user brings work that does not exist yet. Create, but in
  ordinary chat put the drafted title to the user with
  `ask_user_question` first.
- **C adjust** — points at an existing task without closing it: deadline,
  today, priority, title, parent.
- **D chat** — answer normally, touch no todo data.

Resolution order, stopping at the first hit:

1. `app_currentContext` has a focused task → a bare “搞定了” refers to it.
   Name the claimed task in the reply so a wrong guess is visible.
2. Otherwise search (`todo.search` / `todo.list`): exactly one hit → claim it;
   several → `ask_user_question` with the candidates; zero → re-classify and
   ask.
3. No existing reference → B or D per the rules above.

Hard constraints: a completion report never creates a task; ambiguity is asked
about rather than guessed; ordinary chat never creates silently. The tool
descriptions in `packages/desktop/app/main/ai/domain-tools.ts` carry the same contract, and
`tests/unit/ai-persona-intent-triage.spec.ts` pins it.

## Change map

When changing a contract, update all relevant layers:

| Concern | Required locations |
| --- | --- |
| Todo data shape | `packages/desktop/app/shared/todo-types.ts`, `packages/desktop/app/main/files/task-meta.ts`, repo, IPC schema/API |
| Renderer IPC | `packages/desktop/app/shared/ipc-schema.ts`, `packages/desktop/app/shared/todo-list-api.ts`, preload, main handler |
| AI tool | `packages/desktop/app/main/ai/domain-tools.ts`, permission/tool presentation where applicable |
| AI-create envelope | `packages/desktop/app/shared/task-creation.ts`, AI handler/runtime, history decoding, tests |
| AI behavior | `resources/ai/system-prompt.md` and matching tool descriptions |
| AI intent triage | `resources/ai/system-prompt.md` → `意图判断`, `todo_create` / `todo_update` / `todo_search` / `app_currentContext` descriptions, `tests/unit/ai-persona-intent-triage.spec.ts` |
| Plugin MCP/CLI capability | `packages/contracts/src/plugin-packages.ts`, `packages/desktop/app/main/plugin-capabilities/*`, `packages/desktop/app/main/ipc/plugin-capability-handlers.ts`; credentials stay in `config.json` |
| Storage path | `TaskMetaStore` / `TaskDirectoryStore` and every file store; never add a separate title resolver |
| Task metadata | `packages/desktop/app/main/files/task-meta.ts` (`todo.json`) |
| Task repository | `packages/desktop/app/main/files/task-repo.ts`; `packages/desktop/app/main/files/todo-repo.ts` is only a thin facade over it |
| Task search | `packages/desktop/app/main/files/task-search.ts` (no FTS index; body hits are read from disk on demand) |
| User config | `packages/desktop/app/main/settings/store.ts` (`PersistedSettings`) + `packages/desktop/app/main/settings/link-app-store.ts` + `packages/desktop/app/main/tags/tag-service.ts`; never reintroduce a config table |
| Document versions | `packages/desktop/app/main/files/document-versions.ts`, `packages/desktop/app/shared/document-versions.ts`, `packages/desktop/app/main/ipc/document-handlers.ts`, `packages/desktop/app/renderer/components/DocumentVersions.tsx`, `tests/unit/document-versions.spec.ts` |

## Code exploration workflow

Before opening a task, orient yourself in the codebase. The full
step-by-step, including fallback to plain `rg` when CodeGraph is
unavailable, lives in [`docs/code-exploration.md`](docs/code-exploration.md).
In short:

1. `codegraph status --no-color` — confirm the index exists; sync if it
   is stale.
2. `codegraph context <真实用户行为或数据流>` — drive the query with
   concrete user behaviour, not broad keywords. Use exact symbol
   names (`codegraph node / callers / callees / impact`) for any
   non-trivial symbol.
3. `rg` is **not optional**. CodeGraph cannot see IPC channel
   strings, Electron events, dynamic `import()`, YAML plugins,
   CSS classes, or React closure relationships. Always
   cross-check the static graph with `rg`.
4. `codegraph affected <改动文件>` before committing — locate the
   tests that exercise the changed code.

If CodeGraph is unavailable in the current Agent sandbox, fall back
to `rg` plus hand-traced call chains without stopping the task.
Do not invent call relationships from memory.

## Package workspace

The Cordis migration lives under `packages/*`. The Electron bootstrap remains
under `packages/desktop/app/main/index.ts` while it delegates runtime lifecycle to the kernel,
desktop, and feature packages. Remaining facades under `packages/desktop/app/shared` and
`packages/desktop/app/renderer` are import-compatibility shims for the application tree; feature
packages must not depend on the application tree. Editor-specific adapters are
gone.

- `@ai-todo/contracts`: runtime-neutral DTOs, IPC types, service interfaces, and
  contribution contracts.
- `@ai-todo/kernel`: the only direct owner of `@deepseek-ai/cordis`, plus typed
  context, registries, lifecycle, and diagnostics.
- `@ai-todo/platform`: Electron and operating-system adapters.
- `@ai-todo/plugin-management`: plugin package discovery, installation,
  validation, persisted enablement, and packaged-resource lookup. It owns no
  runtime capability.
- `@ai-todo/tasks`, `@ai-todo/documents`, and `@ai-todo/ai`: main-process domain
  packages.
- `@ai-todo/desktop`: the only production composition root for main/preload.
- `@ai-todo/app-ui`, `@ai-todo/plugin-editor-drawing`, and
  `@ai-todo/plugin-editor-mindmap`: renderer packages.
- `@ai-todo/plugin-automation` and `@ai-todo/plugin-pet`: optional plugins.

See [`docs/package-dependencies.md`](docs/package-dependencies.md) for the
dependency diagram and package commands. Import packages through public exports
only. Renderer packages must not import Electron, Node built-ins, or
main-process packages. Do not add a second direct Cordis dependency or any
`@deepseek-ai/dsh-*` runtime package.

## Validation

Run checks proportional to the change:

```bash
pnpm check:boundaries
pnpm check:packages
pnpm typecheck
pnpm vitest run <relevant-specs>
pnpm build
```

Storage changes should cover stable repeated resolution, adoption of files
created outside the app, successful rename, failed rename, and all document
kinds. There is no migration hand-off to test any more — 2.0 removed every
migration path (ADR-008).
AI-create changes
should cover envelope round trips, literal user text, local-date handling,
history replay, ordinary-chat isolation, and collapsed-panel request delivery.
Intent-triage changes are prompt-only: run
`tests/unit/ai-persona-intent-triage.spec.ts`, which pins the four buckets,
the close-loop constraints, and the rule that every tool the prompt names must
be registered in `packages/desktop/app/main/ai/domain-tools.ts`. Note the model-facing tool
names are snake_case (`todo_update`), not the dotted IPC channels
(`todo:update`) — the prompt must use the former.

Preserve unrelated dirty-worktree changes. Use `apply_patch` for focused edits.

