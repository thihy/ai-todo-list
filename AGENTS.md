# AI Contributor Guide

This file is the fast, authoritative entry point for AI coding agents working
in this repository. Read it before changing task creation, AI conversations,
or on-disk storage. Detailed contracts live in
[`docs/task-creation-and-storage.md`](docs/task-creation-and-storage.md).

## Product vocabulary

- **Task / Todo**: the user-owned work item stored in `todos`.
- **Subtask**: a normal task whose `parentId` points to another real task.
- **Today**: `plannedFor === local YYYY-MM-DD`; it is independent of `dueAt`.
- **Progress document**: Markdown content stored as `progress.md`. Do not
  confuse it with numeric `todos.progress` or `progress_log` timeline entries.
- **Note**: a Markdown task document (`note_md`).
- **Drawing**: an Excalidraw JSON document.
- **Project**: a legacy nullable string in the data model, not a supported
  product entity. Do not expose it in new UI or let AI infer/write it unless a
  future project-management feature explicitly defines the concept end to end.

## Non-negotiable invariants

1. SQLite owns task metadata and stable task-directory associations. Local files
   own document existence, names and current content. Do not recreate document
   or drawing state tables (`document_versions` and `drawings` were removed in v24).
2. A task has exactly one stable directory association in `todos.storage_dir`.
3. New directory names start with the first six characters of the todo ID:
   `{todoId[0:6]}-{slugifiedTitle}`.
4. Never recompute a task directory from its current title on every access.
5. A title rename may best-effort rename the directory. Update `storage_dir`
   only after the filesystem rename succeeds. On failure, keep using the old
   associated directory; never create a replacement directory.
6. Progress, notes, drawings, thumbnails, and attachments for a task must all
   resolve through the same `TaskDirectoryStore` association.
7. AI-create intent must be explicit (`intent: 'create-task'`). Do not infer it
   from which component appears to have sent a plain string.
8. Form creation calls `todo.create` directly and does not invoke the AI.
9. Ordinary AI chat is triaged by intent, but it never *silently* creates a
   task: a create during ordinary chat requires the user's explicit
   confirmation. A report that closes an existing loop must update that task,
   never create a stand-in.
10. Never invent task IDs, especially `parentId`. Query real rows first.

## Current storage layout

```text
{dataDir}/
  todos.db
  todos/
    {storage_dir}/
      todo.json
      progress.md
      {noteSlug}.md
      {drawingSlug}.excalidraw
      thumbs/{drawingId}.thumb.png
      attachments/{attachmentId}-{filename}
```

Important implementation points:

- Stable association: `src/main/files/task-directories.ts`
- Path-safe names: `src/main/files/paths.ts`
- Rename behavior: `src/main/files/rename-hooks.ts`
- Task metadata file: `src/main/files/task-meta.ts`
- Text-document projection: `src/main/files/documents.ts`
- Drawing projection: `src/main/files/drawings.ts`
- Attachment projection: `src/main/files/inbox.ts`
- Schema and migrations: `src/main/db/schema.ts`

A document file carries its own version records: Markdown keeps them in a
trailing comment block, drawings in a top-level `versions` field. A record
is version number (auto-incrementing per document), time, and description —
never a body copy. Bodies for past versions come from Git history
(`src/main/git-history.ts`). Main-process reads strip the records and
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
Only `.md` and `.excalidraw` are documents. Import copies these file types into
the task directory without overwriting existing files; local file links store a
`file:` URL and never copy the referenced source.

`todo.json` is the task's own metadata file (v36+). Besides the task-field
snapshot it carries the task's child records: `links`, `attachments` and
`progressLog` (they were the `todo_links`, `inbox_attachments` and
`progress_log` tables). They are task data, so they move with the task
directory and travel with a backup. `TaskMetaStore` owns the file: it reads
and writes it atomically (temp file + rename) and keeps an id → task index so
a link / attachment / progress entry can be found by id. Writing the task-field
snapshot must not drop those records — use `writeSnapshot`, never a raw
overwrite. The progress timeline keeps its 5-minute burst-merge rule
(`mergeProgressEntry`).

The storage sections in `docs/architecture.md` describe an older flat-file
layout and must not be used as the implementation contract.

User configuration that is not task data lives in the settings config file
(`config.json`), not in SQLite. Application-link definitions (app + template
schemas, pin state, last-used time) moved out of the `link_applications` table
in v34 and are stored in `PersistedSettings.linkApplications`; the store is
`src/main/settings/link-app-store.ts`. Task-side link **instances** belong to
`todo.json`, not to this config file. A migration that moves data out of
SQLite must export it in the migration phase and hand it over during
bootstrap — writing the config file needs `SettingsStore`, which `openDb()`
does not have. The backup service copies `config.json` alongside the database
so user configuration survives a restore.

The tag **catalog** (name + colour + retired timestamp) moved the same way in
v35: it is `PersistedSettings.tags`, written through
`SettingsStore.getTagCatalog()` / `setTagCatalog()`, and served by
`src/main/tags/tag-service.ts`. The per-task tag **associations** are task data
and stay in the `tags` table until the `todos` table itself moves to
`todo.json`. A catalog edit writes the config file first and then the
associations; if the database step fails, the config file is rolled back.

## Task creation paths

### Form creation

`src/renderer/components/Composer.tsx` submits structured fields directly to
`window.todoList.todo.create`. Supported UI concepts are title, status,
priority, due date, tags, and `plannedFor` (“加入今日待办”). There is no
project field.

### AI creation

The renderer sends the literal user text plus `intent: 'create-task'`. Main
encodes a structured wire envelope with
`encodeTaskCreationEnvelope()` from `src/shared/task-creation.ts`:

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
descriptions in `src/main/ai/domain-tools.ts` carry the same contract, and
`tests/unit/ai-persona-intent-triage.spec.ts` pins it.

## Change map

When changing a contract, update all relevant layers:

| Concern | Required locations |
| --- | --- |
| Todo data shape | `src/shared/todo-types.ts`, schema/migration, repo, IPC schema/API |
| Renderer IPC | `src/shared/ipc-schema.ts`, `src/shared/todo-list-api.ts`, preload, main handler |
| AI tool | `src/main/ai/domain-tools.ts`, permission/tool presentation where applicable |
| AI-create envelope | `src/shared/task-creation.ts`, AI handler/runtime, history decoding, tests |
| AI behavior | `resources/ai/system-prompt.md` and matching tool descriptions |
| AI intent triage | `resources/ai/system-prompt.md` → `意图判断`, `todo_create` / `todo_update` / `todo_search` / `app_currentContext` descriptions, `tests/unit/ai-persona-intent-triage.spec.ts` |
| Storage path | `TaskDirectoryStore` and every file store; never add a separate title resolver |
| Task metadata | `src/main/files/task-meta.ts` (`todo.json`), `src/main/db/task-children-migration.ts` (v36 handoff) |
| User config | `src/main/settings/store.ts` (`PersistedSettings`) + `src/main/settings/link-app-store.ts` + `src/main/tags/tag-service.ts`; never reintroduce a config table |
| Document versions | `src/main/files/document-versions.ts`, `src/shared/document-versions.ts`, `src/main/ipc/document-handlers.ts`, `src/renderer/components/DocumentVersions.tsx`, `tests/unit/document-versions.spec.ts` |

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

## Validation

Run checks proportional to the change:

```bash
pnpm typecheck
pnpm vitest run <relevant-specs>
pnpm build
```

Storage changes should cover stable repeated resolution, legacy adoption,
successful rename, failed rename, and all document kinds. AI-create changes
should cover envelope round trips, literal user text, local-date handling,
history replay, ordinary-chat isolation, and collapsed-panel request delivery.
Intent-triage changes are prompt-only: run
`tests/unit/ai-persona-intent-triage.spec.ts`, which pins the four buckets,
the close-loop constraints, and the rule that every tool the prompt names must
be registered in `src/main/ai/domain-tools.ts`. Note the model-facing tool
names are snake_case (`todo_update`), not the dotted IPC channels
(`todo:update`) — the prompt must use the former.

Preserve unrelated dirty-worktree changes. Use `apply_patch` for focused edits.

