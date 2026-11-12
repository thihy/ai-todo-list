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

1. **All data lives in files, not in SQLite.** A task is a directory plus one
   `todo.json`; the `todos` / `tags` / `todos_fts` tables were retired in
   v37, and the last remaining table (`conversations`) was retired in v38
   (1.1.0). A fresh install no longer creates a database file at all; an
   existing one is migrated once and then deleted. Migration cleanup
   retires every leftover dead table (`src/main/db/legacy-db-cleanup.ts`)
   before the file is removed — a leftover table (e.g. `memo_attachments`,
   which v33 missed) would otherwise keep the database alive forever.
   Local files own document
   existence, names and current content. Do not recreate task, document,
   drawing or conversation state tables (`document_versions` and `drawings`
   were removed in v24).
1b. **AI conversations live in the workspace.** A conversation is a directory
   under `<workspace>/conversations/<base64url(id)>/` holding
   `conversation.json` (the list metadata) plus `sessions/*.jsonl` (the
   transcript). The workspace is `<dataDir>/ai-workspace` unless the user
   configured another path; the legacy `dsh_workspace` directory is renamed
   on upgrade. The AI may read its own history but must never write into
   `<workspace>/conversations/`.
2. The task↔directory association lives **in the file itself**: `todo.json`
   records the task `id`. The index is a scan of `todos/*/todo.json`
   (`TaskMetaStore.reindex`), not a database column. Never recompute a task
   directory from its current title.
3. New directory names start with the first six characters of the task ID:
   `{taskId[0:6]}-{slugifiedTitle}`. Legacy directories keep the name they
   already had — the v37 migration reuses `todos.storage_dir` from the old
   database instead of moving a task to a freshly computed directory.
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

## Current storage layout

```text
{dataDir}/
  todos/
    {taskDir}/
      todo.json
      progress.md
      {noteSlug}.md
      {drawingSlug}.excalidraw
      thumbs/{drawingId}.thumb.png
      attachments/{attachmentId}-{filename}
  ai-workspace/                     # AI 工作区（可被用户改到别处）
    conversations/
      {base64url(conversationId)}/
        conversation.json           # 对话列表元数据
        sessions/*.jsonl            # 对话记录
    images/                         # 内容寻址图片
    inbox/                          # AI 输入框附件
  pet-agent/
    host.json                       # 桌宠宿主状态
    state.json                      # 桌宠协调状态
```

Important implementation points:

- Stable association + task state file: `src/main/files/task-meta.ts`
  (`TaskMetaStore`)
- Directory resolver: `src/main/files/task-directories.ts`
  (`TaskDirectoryStore`)
- Task repository: `src/main/files/task-repo.ts` (`TaskRepo`)
- Search: `src/main/files/task-search.ts` (`TaskSearch`, replaces FTS5)
- Path-safe names: `src/main/files/paths.ts`
- Rename behavior: `src/main/files/rename-hooks.ts`
- Text-document projection: `src/main/files/documents.ts`
- Drawing projection: `src/main/files/drawings.ts`
- Attachment projection: `src/main/files/inbox.ts`
- Schema and migrations: `src/main/db/schema.ts`
- Task row migration (v37): `src/main/db/task-rows-migration.ts`
- Conversation storage (v38 / 1.1.0): `src/main/files/conversation-store.ts`
  (`ConversationStore`)
- Conversation legacy migration: `src/main/db/conversation-legacy.ts`
- Legacy table retirement (before the db file is deleted):
  `src/main/db/legacy-db-cleanup.ts`
- Task data auto-commit (only when `<dataDir>/todos` is a Git repo):
  `src/main/files/task-auto-commit.ts`
- Workspace resolution + legacy rename: `src/main/ai/workspace.ts`
- Legacy AI storage migration: `src/main/ai/ai-storage-migration.ts`
- Pet state files: `src/main/pet/pet-store.ts`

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

`todo.json` is the task's own state file — since v37 it is the **only**
copy of the task. It carries:

- the task fields (`id`, `kind`, `title`, `status`, `priority`, `tags`,
  `dueAt`, `plannedFor`, `progress`, `parentId`, timestamps, `metadata`);
- the task's child records: `links`, `attachments` and `progressLog` (they
  were the `todo_links`, `inbox_attachments` and `progress_log` tables);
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
`src/main/tags/tag-service.ts`. The per-task tag **associations** are task
data and moved into `todo.json` in v37 (the `tags` table is retired) — they
travel with the task directory. A catalog edit writes the config file first
and then the associations; if the association step fails, the config file is
rolled back.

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
| Storage path | `TaskMetaStore` / `TaskDirectoryStore` and every file store; never add a separate title resolver |
| Task metadata | `src/main/files/task-meta.ts` (`todo.json`), `src/main/db/task-children-migration.ts` (v36 handoff), `src/main/db/task-rows-migration.ts` (v37 handoff) |
| Task repository | `src/main/files/task-repo.ts`; `src/main/db/todo-repo.ts` is only a thin facade over it |
| Task search | `src/main/files/task-search.ts` (no FTS index; body hits are read from disk on demand) |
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
successful rename, failed rename, and all document kinds. Task-data changes
(v37) should also cover the v37 hand-off: legacy rows exported to
`migration-backups/tasks-v37.json`, tasks imported into `todo.json`,
idempotent re-import, and the legacy directory name being reused.
AI-create changes
should cover envelope round trips, literal user text, local-date handling,
history replay, ordinary-chat isolation, and collapsed-panel request delivery.
Intent-triage changes are prompt-only: run
`tests/unit/ai-persona-intent-triage.spec.ts`, which pins the four buckets,
the close-loop constraints, and the rule that every tool the prompt names must
be registered in `src/main/ai/domain-tools.ts`. Note the model-facing tool
names are snake_case (`todo_update`), not the dotted IPC channels
(`todo:update`) — the prompt must use the former.

Preserve unrelated dirty-worktree changes. Use `apply_patch` for focused edits.

