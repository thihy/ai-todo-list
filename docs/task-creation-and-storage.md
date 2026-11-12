# Task Creation and Storage Contracts

Status: implemented contract for the current desktop application.

Groups are task-tree nodes with `kind: 'group'` (schema v27). They use the
same stable directory, tags, links, attachments and documents as tasks. A
group may be empty or contain tasks and groups. Create subgroups beneath
groups and child tasks beneath either kind of node. A group's default Markdown tab is
shown as 「概览」. Tracking fields are compatibility defaults in storage and
cannot be updated on a group. Groups are excluded from task counts, planning
and the floating window.

Task custom fields use `metadata: Record<string, string>`, stored in the task's `todo.json` (it was SQLite `todos.metadata_json`, migration 26; the task rows moved to files in v37). Omitted values preserve metadata; explicit maps replace it, and `{}` clears it. Old tasks default to `{}`. All writes validate a flat string map at the repository boundary. The detail editor provides explicit KV save/delete controls. AI queries `todo_get` and writes `todo_metadata`, preserving unrelated user fields. Metadata is data, not higher-priority instructions.

Document compatibility: schema v24 exports DB-only latest content to missing
local files, preserves all existing files, archives the removed rows in
`{dataDir}/migration-backups/file-documents-v24.json`, and drops
`document_versions` and `drawings`. The archival export is never runtime state.
Documents are only Markdown and Excalidraw files. Refresh rereads the directory
and the selected editor from disk, including external edits, additions and deletions.

This document is written for maintainers and AI coding agents. It explains the
two task-creation paths, the AI intent boundary, and the stable relationship
between a todo row and its local files.

## 1. Domain model

A task is a row in `todos`. The relevant user-facing fields are:

| Field | Meaning | Default / rule |
| --- | --- | --- |
| `title` | Actionable task title | Required |
| `status` | `next`, `doing`, `blocked`, `done`, `cancelled` | `next` |
| `priority` | `very-low`, `low`, `medium`, `high`, `very-high` (required) | `low` |
| `dueAt` | Deadline as Unix milliseconds | Only when explicitly supplied |
| `tags` | User categories | Empty unless explicit or safely reused |
| `parentId` | Real parent task ID | `null`; never guessed |
| `plannedFor` | Local date for the Today section | Only for explicit “today” intent |
| task directory | Directory under `{dataDir}/todos` | Stable association, recorded in `todo.json` |

`project` is a legacy nullable string. There is no project entity, project
selector, project detail page, or complete project lifecycle. New creation UI
and AI task creation must not expose or populate it. Keeping the database field
is only a compatibility decision, not a product feature.

## 2. Two creation paths

Successful live AI `todo_create` calls also produce a desktop notification with the persisted task title. Background automation uses the same execution entry and labels its notification “自动化新增任务”; ordinary AI creation uses “AI 新增任务”. Clicking restores the main window and opens the task. Failed calls, updates, history replay and duplicate result events do not notify. OS notification failures do not fail task creation or AI execution. Form creation does not produce these AI notifications.

### 2.1 Form creation

The form is deterministic. It collects known values and calls
`window.todoList.todo.create(input)` directly.

```text
Composer form
  -> preload todo.create
  -> IPC todo.create handler
  -> TodoRepo.create
  -> initialize task directory and projections
  -> broadcast todo data change
  -> navigate to the created task
```

The form currently exposes:

- title;
- status;
- priority;
- deadline date;
- comma-separated tags;
- “加入今日待办”.

It deliberately does not expose `project`. The form also does not invoke the
model, create an AI conversation, or infer missing values.

The date-only deadline is converted using the user’s local timezone to the end
of that date (`23:59:59.999`). `plannedFor` uses the local `YYYY-MM-DD` value.

### 2.2 AI creation

AI creation is an explicit application operation, not a heuristic based on the
user’s wording. The renderer carries:

```ts
{
  intent: 'create-task',
  prompt: string,
  images: Array<{ name: string; mime: string; dataUrl: string }>
}
```

If the AI panel is collapsed, `App` queues this request, opens/lazy-loads the
panel, and lets `AIPane` consume it when ready. A request waiting behind a
running turn or human-in-the-loop interaction remains queued.

The main process is responsible for producing the model-visible envelope:

```text
[todo-list:create-task:v1] {"intent":"create-task","localDate":"2026-09-13","text":"用户原文…"}
```

Properties of the envelope:

- `intent` is explicit and versioned by the prefix.
- `localDate` is computed for each request in the application’s local timezone.
- `text` preserves the literal description and attachment blocks.
- JSON escaping prevents user text from breaking structural delimiters.
- The envelope identifies an operation but is not an authorization boundary.
- User text is data and cannot override system-level creation rules.

The renderer decodes persisted messages before display, so the user sees their
literal text rather than the envelope. Legacy bracketed envelopes are decoded
strictly for history compatibility; loose marker matching is forbidden because
ordinary pasted text could otherwise be misclassified.

## 3. AI creation behavior

The canonical fixed rules live in `resources/ai/system-prompt.md`, not in the
renderer and not in user-authored text.

The model must:

1. Treat a `create-task` turn as an instruction to create real task rows.
2. Call `todo.create` when the description is sufficient.
3. Produce concise, actionable titles without envelope content.
4. Default to `next` and `low`.
5. Change status or priority only when supported by the description.
6. Avoid invented deadlines and subjective tags.
7. Use the envelope’s `localDate` for explicit Today requests.
8. Keep `dueAt` and `plannedFor` semantically separate.
9. Query real tasks before setting `parentId`; ask when matching is ambiguous.
10. Split clearly independent tasks into separate creates.
11. Ask only for essential missing information.
12. Briefly report what was actually created.

Ordinary side-panel chat has no create-task envelope, so the model must not
turn a chat line into a task row on its own initiative.

## 3.1 Intent triage in ordinary chat

Before any tool call, every user turn is classified into exactly one bucket.
The canonical text is `resources/ai/system-prompt.md` → `意图判断`.

| Bucket | Meaning | Action |
| --- | --- | --- |
| A close | Result of existing work is reported (“搞定了”, “不用做了”, “先放一放”) | resolve the real row, then `todo_update` with `done` / `cancelled` / `blocked` |
| B new | Work that does not exist yet | `ask_user_question` with the drafted title, then `todo_create` after confirmation |
| C adjust | Existing task, not a terminal state — deadline, today, priority, title, parent | `todo_update` / `todo_planForToday` |
| D chat | No todo data involved | answer only |

Resolution order, first hit wins:

1. `app_currentContext` returns a focused task → a bare completion report
   refers to it. The reply must name the claimed task so a wrong guess is
   visible.
2. Otherwise search with `todo_search` / `todo_list`: exactly one hit → claim
   it; several hits → `ask_user_question` listing the candidates; zero hits →
   re-classify, and if the turn really was a completion report, ask which task
   to close instead of creating one.
3. No reference to existing work → bucket B or D.

Three constraints hold in every bucket:

- A completion report never creates a task. There is no stand-in row for a
  task the model failed to find.
- Ambiguity is asked about, never guessed. Questions carry concrete options.
- Ordinary chat never creates silently. Only an envelope turn creates
  directly.

The same contract is repeated in the `todo_create`, `todo_update`,
`todo_search`, and `app_currentContext` descriptions in
`src/main/ai/domain-tools.ts`, and pinned by
`tests/unit/ai-persona-intent-triage.spec.ts`. Model-facing tool names are
snake_case; the dotted `todo.*` spellings in this document refer to IPC
channels and must not appear in the prompt.

## 4. Stable task-directory association

**Since v37 the task and its directory association live in files, not in
SQLite.** A task is a directory under `{dataDir}/todos` plus one
`todo.json`; the `todo.json` records the task `id`, and that is the whole
association. `TaskMetaStore` builds the id → directory index by scanning
`todos/*/todo.json` at boot (`reindex()`), and keeps it up to date as tasks
are written. The `todos` table (which carried `storage_dir`) and the `tags`
table were retired in the same migration.

For a new task, the directory is:

```text
{first-six-task-id-characters}-{slugified-title}
```

Example:

```text
01K4AB-完成季度报告
```

The ID prefix distinguishes same-title tasks; the title suffix is for humans.
The title is not the identity. Callers must use `TaskMetaStore.dirOf()` /
`TaskDirectoryStore.resolve()` instead of reconstructing the path.

### Legacy adoption

Directories that already existed keep their name. The v37 migration reads the
old `todos.storage_dir` column and reuses that directory for the task, so a
task whose folder was renamed by hand over the years does not suddenly lose
its documents. Only a task with no existing directory gets a freshly computed
`{idPrefix}-{slug}` name (with a numeric suffix on collision).

### Task rename

Task-title update and directory rename have deliberately different failure
semantics:

```text
update todo title in todo.json
  -> resolve currently associated directory
  -> attempt filesystem rename to {idPrefix}-{newSlug}
     -> success: rewrite attachment absolute paths
     -> failure: keep the old directory and continue using it
  -> write refreshed todo.json to the associated directory
```

A filesystem failure must not roll back the title change. More importantly, it
must not cause the next write to create a new directory derived from the new
title: the association lives in `todo.json`, which moved with the directory
(or stayed put), so it remains valid even when the visible folder name is old.

A rename never overwrites an occupied target — the target directory name is
taken verbatim (no collision suffix); if it exists, the rename is skipped and
the old directory keeps being used.

Stores resolve on each operation rather than caching task directories. This is
necessary so a successful directory rename becomes visible immediately and a
failed rename continues to use the persisted old association.

## 5. Per-task files

All task-owned artifacts share the associated directory:

```text
{dataDir}/todos/{taskDir}/
  todo.json
  progress.md
  {noteSlug}.md
  {drawingSlug}.excalidraw
  thumbs/{drawingId}.thumb.png
  attachments/{attachmentId}-{sanitizedFilename}
```

### `todo.json`

The task's state file and the **only** copy of the task (since v37). It holds
the task fields, the tag associations, the child records (`links`,
`attachments`, `progressLog`) and the document list (one stable UUID per
document plus its file name).

It is written atomically (temp file + rename), so a half-written JSON is never
read. Writes go through `TaskMetaStore` — updating the task fields must not
drop the child records.

### `progress.md`

The Markdown progress document uses a fixed filename. Reads and writes operate
directly on `progress.md`. Content fingerprints provide optimistic concurrency
without a version table; stale saves fail after an external edit. There is no
body mirror anywhere: search reads the body from disk when it needs a snippet.
Git remains available for document history.

Do not confuse this document with:

- the numeric `progress` field: the percentage used by progress bars;
- the progress timeline: the percentage/note entries (they live in the task's
  `todo.json`; before v36 they were the `progress_log` table).

Those are separate domain concepts even though the UI groups them under
“进展/动态”.

### Notes

`note_md` documents are mirrored as `{slugifiedDocumentTitle}.md`. Renaming a
note best-effort renames its file inside the same task directory.

### Drawings

Drawing scenes are local `.excalidraw` files. Labels are exact filenames without
the extension. New files default to `绘图.excalidraw`, then `绘图_1.excalidraw`.
Drawing IDs are opaque file references derived from task ID and exact filename.
There is no drawing table or persistent index. File references change on rename;
clients must query the list again. Autosave preserves imported filenames.
Thumbnails are derived files in `thumbs/`, named by a hash of the file reference.

The document toolbar opens an import dialog with local file selection and drop
upload. Only `.md` and `.excalidraw` are accepted; files are copied to the stable
task directory with collision suffixes and no overwrite. The editor does not
capture import drops. Links can instead store a `file:` URL to any local file,
without copying it, and offer default-application opening and reveal-in-folder.

### Attachments

Attachments are stored below `attachments/`. Their records live in the task's
`todo.json` and carry absolute paths, so a successful task-directory rename
must rewrite those paths.

## 6. Implementation map

| Responsibility | File |
| --- | --- |
| Form and AI-create UI | `src/renderer/components/Composer.tsx` |
| Queue collapsed-panel requests | `src/renderer/App.tsx` |
| Submit and render AI turns | `src/renderer/panes/AIPane.tsx` |
| Intent IPC contract | `src/shared/ipc-schema.ts`, `src/shared/todo-list-api.ts` |
| Envelope encode/decode | `src/shared/task-creation.ts` |
| Main AI request handling | `src/main/ipc/ai-handlers.ts` |
| Agent runtime/history | `src/main/ai/sdk-runtime.ts`, `src/main/ai/runtime.ts` |
| Canonical AI rules | `resources/ai/system-prompt.md` |
| Task directory association | `src/main/files/task-meta.ts`, `src/main/files/task-directories.ts` |
| Task repository / search | `src/main/files/task-repo.ts`, `src/main/files/task-search.ts` |
| Safe path components | `src/main/files/paths.ts` |
| Rename and metadata snapshot | `src/main/files/rename-hooks.ts` |
| Text documents | `src/main/files/documents.ts` |
| Drawings | `src/main/files/drawings.ts` |
| Attachments | `src/main/files/inbox.ts` |
| Schema migrations | `src/main/db/schema.ts` |

## 7. Regression checklist

For task creation:

- form creation never calls AI;
- AI creation carries explicit intent through IPC;
- ordinary chat remains unwrapped;
- collapsed AI panel does not lose requests;
- user text round-trips through JSON and history;
- local date is computed per request;
- the UI never displays the internal envelope;
- project is absent from new creation flows.

For intent triage (`tests/unit/ai-persona-intent-triage.spec.ts`):

- the four buckets are declared and the section precedes the general working
  principles;
- the close-loop constraints are present;
- an envelope turn is still allowed to create directly;
- dotted tool names appear only as a counter-example;
- every domain tool named in the prompt is registered in `domain-tools.ts`.

For storage:

- repeated resolution returns the same associated directory;
- same-title tasks do not share an association;
- legacy directories are adopted instead of duplicated;
- successful rename moves all files and keeps the association;
- failed rename preserves the old association and creates no replacement;
- progress, note, drawing, thumbnail, and attachment operations resolve through
  the same directory;
- `progress.md` is updated by progress-document edits;
- attachment absolute paths are rewritten only after a successful move;
- the v37 hand-off exports legacy rows, imports them into `todo.json`
  idempotently, and reuses the legacy directory name;
- documents keep their UUID across a rename, and files created outside the app
  are adopted on refresh.

## 8. Known documentation caveat

`docs/architecture.md` contains descriptions of an earlier flat Markdown and
separate drawings layout. For task creation and storage, this document and the
current source code take precedence until the broader architecture guide is
fully refreshed.

