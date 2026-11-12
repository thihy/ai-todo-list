// SQLite schema + migrations for task metadata and non-document domain data.
// Markdown and Excalidraw documents are authoritative local files (since v24).

import Database from 'better-sqlite3';
import { newId } from '../ids';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { migrateFileDocuments } from './file-documents-migration';
import { exportLegacyTagCatalog } from './tag-legacy';
import { exportLegacyTaskChildren } from './task-children-migration';
import { exportLegacyLinkApps } from './link-app-legacy';
import { exportLegacyTaskRows } from './task-rows-migration';
import { exportLegacyConversations } from './conversation-legacy';

export { SCHEMA_VERSION } from './schema-version';

const MIGRATIONS: ReadonlyArray<{ version: number; sql: string; run?: (db: Database.Database) => void }> = [
  {
    version: 1,
    sql: `
      CREATE TABLE schema_meta (
        version INTEGER PRIMARY KEY
      );

      CREATE TABLE todos (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('inbox','next','doing','blocked','done')),
        priority TEXT NOT NULL CHECK (priority IN ('none','low','medium','high')),
        project TEXT,
        due_at INTEGER,
        body_path TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        done_at INTEGER
      );
      CREATE INDEX idx_todos_status ON todos(status);
      CREATE INDEX idx_todos_due_at ON todos(due_at);
      CREATE INDEX idx_todos_project ON todos(project);
      CREATE INDEX idx_todos_updated_at ON todos(updated_at DESC);

      CREATE TABLE tags (
        todo_id TEXT NOT NULL,
        tag TEXT NOT NULL,
        PRIMARY KEY(todo_id, tag),
        FOREIGN KEY(todo_id) REFERENCES todos(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_tags_tag ON tags(tag);

      CREATE TABLE drawings (
        id TEXT PRIMARY KEY,
        todo_id TEXT NOT NULL,
        title TEXT,
        path TEXT NOT NULL,
        thumb_path TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY(todo_id) REFERENCES todos(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_drawings_todo ON drawings(todo_id);

      CREATE TABLE content_versions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        todo_id TEXT NOT NULL,
        body TEXT NOT NULL,
        saved_at INTEGER NOT NULL,
        FOREIGN KEY(todo_id) REFERENCES todos(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_versions_todo ON content_versions(todo_id, saved_at DESC);

      CREATE TABLE inbox_attachments (
        id TEXT PRIMARY KEY,
        todo_id TEXT NOT NULL,
        file_path TEXT NOT NULL,
        mime TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        FOREIGN KEY(todo_id) REFERENCES todos(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_attach_todo ON inbox_attachments(todo_id);

      CREATE VIRTUAL TABLE todos_fts USING fts5(
        title,
        body,
        content='todos',
        content_rowid='rowid',
        tokenize='unicode61 remove_diacritics 2'
      );

      CREATE TRIGGER todos_fts_insert AFTER INSERT ON todos BEGIN
        INSERT INTO todos_fts(rowid, title, body) VALUES (new.rowid, new.title, '');
      END;
      CREATE TRIGGER todos_fts_delete AFTER DELETE ON todos BEGIN
        INSERT INTO todos_fts(todos_fts, rowid, title, body) VALUES('delete', old.rowid, old.title, '');
      END;
      CREATE TRIGGER todos_fts_update AFTER UPDATE ON todos BEGIN
        INSERT INTO todos_fts(todos_fts, rowid, title, body) VALUES('delete', old.rowid, old.title, '');
        INSERT INTO todos_fts(rowid, title, body) VALUES (new.rowid, new.title, '');
      END;

      CREATE TRIGGER trg_touch_updated_at AFTER UPDATE ON todos
      BEGIN
        UPDATE todos SET updated_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = NEW.id;
      END;
    `,
  },
  {
    version: 2,
    // Groups are a hand-edited directory TREE — distinct from the `project`
    // field / tags. Tasks (todos) are "files" filed under a group. A task's
    // group_id may be null (= unfiled / root). Deleting a group un-files its
    // tasks rather than deleting them, and cascades to child groups.
    sql: `
      CREATE TABLE groups (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        parent_id TEXT,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (parent_id) REFERENCES groups(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_groups_parent ON groups(parent_id);

      ALTER TABLE todos ADD COLUMN group_id TEXT;
      CREATE INDEX idx_todos_group ON todos(group_id);
    `,
  },
  {
    version: 3,

    sql: `
      CREATE TABLE conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        archived INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX idx_conversations_updated ON conversations(updated_at DESC);
      CREATE INDEX idx_conversations_archived ON conversations(archived);
    `,
  },
  {
    version: 4,
    // Cache markdown body on the todos row itself so FTS5 snippet() can
    // find something to highlight. The external-content FTS5 table reads
    // the `body` column directly from `todos`, so storing the markdown
    // here is what makes search() snippets non-empty. content_versions
    // remains the authoritative history (only the latest body is mirrored).
    sql: `
      ALTER TABLE todos ADD COLUMN body TEXT NOT NULL DEFAULT '';

      DROP TRIGGER IF EXISTS todos_fts_insert;
      DROP TRIGGER IF EXISTS todos_fts_delete;
      DROP TRIGGER IF EXISTS todos_fts_update;

      CREATE TRIGGER todos_fts_insert AFTER INSERT ON todos BEGIN
        INSERT INTO todos_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
      END;
      CREATE TRIGGER todos_fts_delete AFTER DELETE ON todos BEGIN
        INSERT INTO todos_fts(todos_fts, rowid, title, body)
          VALUES('delete', old.rowid, old.title, old.body);
      END;
      CREATE TRIGGER todos_fts_update AFTER UPDATE ON todos BEGIN
        INSERT INTO todos_fts(todos_fts, rowid, title, body)
          VALUES('delete', old.rowid, old.title, old.body);
        INSERT INTO todos_fts(rowid, title, body)
          VALUES (new.rowid, new.title, new.body);
      END;
    `,
  },
  {
    version: 5,
    // SubTask support: a todo can now have a parent todo (parent_id).
    // The model is "tasks can have sub-tasks, but groups can NOT be children
    // of tasks" (a group is a directory; a task is a file). Self-FK with
    // ON DELETE SET NULL so deleting a parent promotes its subtasks to
    // top-level rather than cascading — subtasks are independent units of
    // work that should survive the parent's deletion.
    //
    // We do NOT use a CYCLE prevention check (SQLite supports it via WITH
    // RECURSIVE but the cost is high for a common query). Instead the
    // application layer (todo.update) refuses to set parent_id to a
    // descendant of the current todo before issuing the UPDATE.
    sql: `
      ALTER TABLE todos ADD COLUMN parent_id TEXT;
      CREATE INDEX idx_todos_parent ON todos(parent_id);
    `,
  },
  {
    version: 6,
    // Remove the Group concept entirely. Everything is a Task now; a Task may
    // have SubTasks via parent_id (added in v5). Former groups become top-level
    // tasks; the tasks that were filed under a group become that group's
    // SubTasks, preserving the hierarchy as a pure Task tree.
    //
    // body_path is NOT NULL but vestigial — MarkdownStore.readBody computes the
    // real path from the id and tolerates a missing file, so former groups get a
    // placeholder body_path (and body='', the FTS mirror). No .md file is needed.
    //
    // Ordering matters for the self-FK parent_id → todos(id): we insert all
    // former groups AS tasks FIRST (step 1, parent_id NULL), then re-link
    // parent_id in a separate UPDATE so every referenced id already exists
    // when the FK check runs.
    sql: `
      -- 1. Insert each former group as a top-level Task (parent_id NULL for
      --    now; step 2 re-links sub-groups to their parent). The WHERE NOT
      --    EXISTS guards against the (ULID-collision-impossible) case where a
      --    group id already exists as a todo id.
      INSERT INTO todos (id, title, status, priority, project, due_at, body_path, body, created_at, updated_at, done_at, parent_id)
      SELECT g.id, g.name, 'inbox', 'none', NULL, NULL,
             'todos/' || g.id || '.md', '', g.created_at, g.created_at, NULL, NULL
      FROM groups g
      WHERE NOT EXISTS (SELECT 1 FROM todos t WHERE t.id = g.id);

      -- 2. Re-link former sub-groups as subtasks of their parent group (now a
      --    task). All group ids are already in todos after step 1.
      UPDATE todos
      SET parent_id = (SELECT g.parent_id FROM groups g WHERE g.id = todos.id)
      WHERE id IN (SELECT id FROM groups WHERE parent_id IS NOT NULL);

      -- 3. Former member tasks: adopt their group as the parent task. Tasks
      --    that already had a parent_id (were already SubTasks) keep it; the
      --    rest get parent_id = their group_id. This turns the old
      --    group→task→subtask chain into a uniform task→task→subtask tree.
      UPDATE todos
      SET parent_id = group_id
      WHERE group_id IS NOT NULL AND parent_id IS NULL;

      -- 4. Drop the now-obsolete groups table, its index, and the group_id
      --    column. group_id has no FK (v2 added it as a plain TEXT column) and
      --    is only indexed by idx_todos_group, so DROP INDEX must precede
      --    DROP COLUMN.
      DROP INDEX IF EXISTS idx_todos_group;
      DROP TABLE IF EXISTS groups;
      ALTER TABLE todos DROP COLUMN group_id;
    `,
  },
  {
    version: 7,
    // Auto-archive: a task can be soft-archived (archived_at) so finished
    // work declutters the active list without being deleted. Orthogonal to
    // status — a done task "completed > N days ago" is auto-archived by the
    // boot sweep (see index.ts); the user can still find/restore it from the
    // 归档 view. null = active (the common case). Indexed so the default
    // "WHERE archived_at IS NULL" list query stays cheap as the table grows.
    sql: `
      ALTER TABLE todos ADD COLUMN archived_at INTEGER;
      CREATE INDEX idx_todos_archived ON todos(archived_at);
    `,
  },
  {
    version: 8,
    // Status enum cleanup. The old 'inbox' state was confusing (the 收件箱
    // label read as "a place" rather than a lifecycle stage); it collapses
    // into 'next' (未完成). A new 'cancelled' (已取消) state is added for
    // dropped/void work. Final enum: next | doing | done | cancelled | blocked.
    //
    // SQLite can't ALTER a CHECK constraint in place, so we rebuild the
    // todos table: create a copy with the updated CHECK, preserve rowids
    // (so the FTS5 content_rowid mapping stays valid), migrate inbox→next,
    // drop the old table + its triggers/indexes, rename, recreate indexes
    // + triggers. The external-content FTS5 table (todos_fts) is KEPT —
    // its content='todos' binding re-resolves by name to the rebuilt table.
    // DO NOT drop+recreate todos_fts inside the migration transaction: doing
    // so leaves the FTS5 shadow tables inconsistent and subsequent trigger
    // ops throw SQLITE_CORRUPT ("database disk image is malformed"). Instead
    // we keep the FTS5 table and run 'rebuild' to repopulate it from the
    // rebuilt content table. FK enforcement is OFF for the whole migration
    // phase (see openDb) so DROP TABLE todos doesn't cascade-delete the
    // tags/drawings/content_versions/inbox_attachments children.
    sql: `
      CREATE TABLE todos_new (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('next','doing','blocked','done','cancelled')),
        priority TEXT NOT NULL CHECK (priority IN ('none','low','medium','high')),
        project TEXT,
        due_at INTEGER,
        body_path TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        done_at INTEGER,
        parent_id TEXT,
        archived_at INTEGER,
        FOREIGN KEY (parent_id) REFERENCES todos(id) ON DELETE SET NULL
      );

      INSERT INTO todos_new (rowid, id, title, status, priority, project, due_at, body_path, body, created_at, updated_at, done_at, parent_id, archived_at)
      SELECT rowid, id, title, CASE status WHEN 'inbox' THEN 'next' ELSE status END,
             priority, project, due_at, body_path, body, created_at, updated_at, done_at, parent_id, archived_at
      FROM todos;

      -- Drop the FTS + touch triggers BEFORE the content table so they
      -- don't fire during the rebuild, then DROP the old todos table
      -- (which also drops its indexes — index names are global in SQLite,
      -- so the old table must go before we recreate same-named indexes).
      DROP TRIGGER IF EXISTS todos_fts_insert;
      DROP TRIGGER IF EXISTS todos_fts_delete;
      DROP TRIGGER IF EXISTS todos_fts_update;
      DROP TRIGGER IF EXISTS trg_touch_updated_at;
      DROP TABLE todos;
      ALTER TABLE todos_new RENAME TO todos;

      CREATE INDEX idx_todos_status ON todos(status);
      CREATE INDEX idx_todos_due_at ON todos(due_at);
      CREATE INDEX idx_todos_project ON todos(project);
      CREATE INDEX idx_todos_updated_at ON todos(updated_at DESC);
      CREATE INDEX idx_todos_parent ON todos(parent_id);
      CREATE INDEX idx_todos_archived ON todos(archived_at);

      CREATE TRIGGER todos_fts_insert AFTER INSERT ON todos BEGIN
        INSERT INTO todos_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
      END;
      CREATE TRIGGER todos_fts_delete AFTER DELETE ON todos BEGIN
        INSERT INTO todos_fts(todos_fts, rowid, title, body) VALUES('delete', old.rowid, old.title, old.body);
      END;
      CREATE TRIGGER todos_fts_update AFTER UPDATE ON todos BEGIN
        INSERT INTO todos_fts(todos_fts, rowid, title, body) VALUES('delete', old.rowid, old.title, old.body);
        INSERT INTO todos_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
      END;

      -- NOTE: the old trg_touch_updated_at AFTER UPDATE self-UPDATE trigger is
      -- intentionally NOT recreated. After a content-table rebuild, an AFTER
      -- UPDATE trigger that itself UPDATEs the same row interacts with the
      -- FTS5 external-content shadow tables and corrupts them ("database disk
      -- image is malformed"). updated_at stamping now lives in the app layer
      -- (TodoRepo.update always sets updated_at = now).

      -- Repopulate the kept FTS5 index from the rebuilt content table.
      INSERT INTO todos_fts(todos_fts) VALUES('rebuild');
    `,
  },
  {
    version: 9,
    // Soft-delete (快速恢复 / quick recovery). A task can be logically
    // deleted (deleted_at) so the row + its markdown/drawings survive for
    // undo. Deletion cascades to the whole subtree (the repo's delete()
    // stamps deleted_at on the task + every descendant via a recursive
    // CTE); restore(id) clears it for the subtree. The default list excludes
    // deleted tasks; the 已删除 filter view surfaces them (deletedOnly).
    //
    // A nullable column ADD is enough — no CHECK, no rebuild, no FTS churn.
    // Search/stats exclude deleted rows so they don't leak into results.
    sql: `
      ALTER TABLE todos ADD COLUMN deleted_at INTEGER;
      CREATE INDEX idx_todos_deleted ON todos(deleted_at);
    `,
  },
  {
    version: 10,
    // Progress system. Each task carries a `progress` percent (0–100,
    // default 0) on the todos row for at-a-glance bar rendering, plus a
    // `progress_log` audit table recording every change (percent + optional
    // one-line note + timestamp). The user-facing "录入进展" path is
    // progress.log() (sets the column + appends a log row with a note);
    // todo.update({progress}) sets the column AND appends a note-less log row
    // when the value actually changes, so the timeline stays a complete audit
    // of every progress mutation regardless of source (AI tool, batch op, UI).
    //
    // ALTER TABLE ADD COLUMN is safe here — no FTS rebuild, no trigger churn.
    // The FTS triggers only reference title/body, never progress, so adding a
    // column can't corrupt the external-content shadow tables (see the
    // trg-touch-fts5-corruption note in memory: only a self-UPDATE trigger
    // after a content-table rebuild is the danger; neither applies here).
    sql: `
      ALTER TABLE todos ADD COLUMN progress INTEGER NOT NULL DEFAULT 0;

      CREATE TABLE progress_log (
        id TEXT PRIMARY KEY,
        todo_id TEXT NOT NULL,
        percent INTEGER NOT NULL,
        note TEXT,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (todo_id) REFERENCES todos(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_progress_log_todo ON progress_log(todo_id, created_at DESC);
    `,
  },
  {
    version: 11,
    // Multi-document workspace. Each task owns a list of `task_documents`
    // rows (kind ∈ progress | note_md | drawing | attachment | link). The
    // default `progress` doc is auto-created for every todo; the existing
    // single .md body is migrated into a `note_md` doc with its full
    // content_versions history copied into `document_versions` (re-keyed to
    // the new doc id), so no user content is lost.
    //
    // Content for progress / note_md lives in `document_versions` (DB text,
    // same pattern as the legacy content_versions table — no file-path
    // management, no file-migration churn). Drawings / attachments / links
    // carry no versioned content here; their content is referenced via refId
    // / url and managed by their own stores.
    //
    // Ids for migrated/default docs are deterministic ('<todoId>:progress',
    // '<todoId>:note_md') so the INSERT...NOT EXISTS guards make this
    // idempotent; user-created docs get ULIDs from DocumentStore.create.
    //
    // Pure DDL + data-copy migration — no FTS / trigger churn, safe.
    sql: `
      CREATE TABLE task_documents (
        id TEXT PRIMARY KEY,
        todo_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('progress','note_md','drawing','attachment','link')),
        title TEXT,
        ref_id TEXT,
        url TEXT,
        ord INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (todo_id) REFERENCES todos(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_task_docs_todo ON task_documents(todo_id, ord);

      CREATE TABLE document_versions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        document_id TEXT NOT NULL,
        content TEXT NOT NULL,
        saved_at INTEGER NOT NULL,
        FOREIGN KEY (document_id) REFERENCES task_documents(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_doc_versions_doc ON document_versions(document_id, saved_at DESC);

      -- Default WYSIWYG progress doc for every existing todo (ord 0).
      INSERT INTO task_documents (id, todo_id, kind, title, ref_id, url, ord, created_at, updated_at)
      SELECT id || ':progress', id, 'progress', '进展', NULL, NULL, 0, created_at, created_at
      FROM todos
      WHERE NOT EXISTS (SELECT 1 FROM task_documents d WHERE d.id = todos.id || ':progress');

      -- Migrate the existing .md body (mirrored on todos.body) into a note_md
      -- doc, for todos that actually have content. Deterministic id => idempotent.
      INSERT INTO task_documents (id, todo_id, kind, title, ref_id, url, ord, created_at, updated_at)
      SELECT id || ':note_md', id, 'note_md', '笔记', NULL, NULL, 1, created_at, created_at
      FROM todos
      WHERE body != ''
        AND NOT EXISTS (SELECT 1 FROM task_documents d WHERE d.id = todos.id || ':note_md');

      -- Copy the full content_versions history for the migrated note_md docs,
      -- re-keyed to the new document id. Preserves every saved version.
      INSERT INTO document_versions (document_id, content, saved_at)
      SELECT cv.todo_id || ':note_md', cv.body, cv.saved_at
      FROM content_versions cv
      WHERE EXISTS (SELECT 1 FROM task_documents d WHERE d.id = cv.todo_id || ':note_md');
    `,
  },
  {
    version: 12,
    // Link preview text. Link-kind task_documents can now carry a short
    // `description` (the page's <meta description> / og:description), shown as
    // a subtitle under the link title in the detail's 链接 section. Fetched
    // best-effort by the link.fetchMeta handler when the user adds a link;
    // nullable because not every page has one and the fetch can fail.
    //
    // A nullable ADD COLUMN is safe — no FTS / trigger references task_documents,
    // so there's no external-content shadow-table churn.
    sql: `
      ALTER TABLE task_documents ADD COLUMN description TEXT;
    `,
  },
  {
    version: 13,
    // "今日待办" stamp. A task may carry a `planned_for` value (the local
    // date it's planned for, as `YYYY-MM-DD`, or null). The renderer's
    // 双区域 view splits the list into 今日待办 (rows where planned_for
    // equals today's local date) and 其他任务 (everything else); equality
    // (not range) so yesterday's stamp naturally drops off tomorrow morning
    // without any sweep. Indexed because the upper-section query "WHERE
    // planned_for = todayKey" runs on every list render.
    //
    // Nullable ADD COLUMN is safe here for the same reasons as v9/v10/v12:
    // the FTS triggers only touch title/body, and there's no self-UPDATE
    // trigger that could interact with the external-content shadow tables.
    //
    // Originally introduced as an INTEGER (epoch ms of local 00:00) in
    // v13; corrected to TEXT (local-date string) in v14 — see that
    // migration's comment for the rationale.
    sql: `
      ALTER TABLE todos ADD COLUMN planned_for INTEGER;
      CREATE INDEX idx_todos_planned_for ON todos(planned_for);
    `,
  },
  {
    version: 14,
    // planned_for: INTEGER (epoch ms of local 00:00) → TEXT (local date
    // 'YYYY-MM-DD'). Date strings are tz-stable (the value you wrote is the
    // value you read, regardless of where the laptop wakes up later), and
    // make SQL reads human-grokkable (`WHERE planned_for = '2026-09-11'`).
    //
    // SQLite can't ALTER COLUMN, so we copy rows into a new table, swap
    // them, and rebuild the index. The conversion: for any non-null
    // INTEGER value, format the corresponding local-date 'YYYY-MM-DD' using
    // the stored epoch ms (interpreted in the SYSTEM's local timezone at
    // upgrade time, which is the only sensible choice — the ms was originally
    // computed as Date#setHours(0,0,0,0) in the user's local tz). Nulls
    // stay null. Done in one transaction so a partial migration can never
    // be observed.
    sql: `
      CREATE TABLE todos_new (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('next','doing','blocked','done','cancelled')),
        priority TEXT NOT NULL CHECK (priority IN ('none','low','medium','high')),
        project TEXT,
        due_at INTEGER,
        body_path TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        done_at INTEGER,
        parent_id TEXT,
        archived_at INTEGER,
        deleted_at INTEGER,
        progress INTEGER NOT NULL DEFAULT 0,
        planned_for TEXT,
        FOREIGN KEY (parent_id) REFERENCES todos(id) ON DELETE SET NULL
      );

      INSERT INTO todos_new (id, title, status, priority, project, due_at, body_path, body,
                             created_at, updated_at, done_at, parent_id, archived_at, deleted_at,
                             progress, planned_for)
      SELECT id, title, status, priority, project, due_at, body_path, body,
             created_at, updated_at, done_at, parent_id, archived_at, deleted_at,
             progress,
             CASE
               WHEN planned_for IS NULL THEN NULL
               WHEN typeof(planned_for) = 'text' THEN planned_for
               ELSE strftime('%Y-%m-%d', planned_for / 1000, 'unixepoch', 'localtime')
             END
      FROM todos;

      -- Drop the FTS triggers BEFORE the content table — otherwise they
      -- dangle and corrupt the external-content shadow tables on the
      -- rebuild. Same pattern as the v8 migration.
      DROP TRIGGER IF EXISTS todos_fts_insert;
      DROP TRIGGER IF EXISTS todos_fts_delete;
      DROP TRIGGER IF EXISTS todos_fts_update;

      DROP TABLE todos;
      ALTER TABLE todos_new RENAME TO todos;

      -- v13's index has the same name but is implicitly dropped with the old
      -- table; recreate it against the TEXT column.
      CREATE INDEX idx_todos_planned_for ON todos(planned_for);

      -- Recreate the FTS triggers against the rebuilt content table. The
      -- external-content FTS5 table (todos_fts) is preserved across the
      -- rebuild — its content='todos' binding re-resolves by name. We end
      -- with a 'rebuild' so the shadow tables catch up to the new content.
      CREATE TRIGGER todos_fts_insert AFTER INSERT ON todos BEGIN
        INSERT INTO todos_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
      END;
      CREATE TRIGGER todos_fts_delete AFTER DELETE ON todos BEGIN
        INSERT INTO todos_fts(todos_fts, rowid, title, body)
          VALUES('delete', old.rowid, old.title, old.body);
      END;
      CREATE TRIGGER todos_fts_update AFTER UPDATE ON todos BEGIN
        INSERT INTO todos_fts(todos_fts, rowid, title, body)
          VALUES('delete', old.rowid, old.title, old.body);
        INSERT INTO todos_fts(rowid, title, body)
          VALUES (new.rowid, new.title, new.body);
      END;

      -- The v14 migration never touches title/body — it only renames the
      -- planned_for column from INTEGER to TEXT. The external-content FTS5
      -- shadow tables (todos_fts) are still consistent with the content
      -- table from the prior boot, and the triggers above keep them in
      -- sync for all subsequent INSERT/UPDATE/DELETE. We deliberately do
      -- NOT run 'INSERT INTO todos_fts(todos_fts) VALUES(''rebuild'')' here
      -- the way v8 did — that command tokenizes every row's title+body
      -- synchronously and made first-boot-after-upgrade hang the window
      -- open for several seconds on databases with hundreds of todos
      -- (Windows reported the app as 未响应 during the rebuild). The new
      -- triggers cover ongoing writes; if shadow tables ever drift, the
      -- user can recover with a manual 'rebuild' from a sqlite shell.
    `,
  },
  {
    version: 15,
    // Stable DB-backed association between a todo and its directory under
    // {dataDir}/todos.  It is intentionally independent from the title:
    // title changes may rename the directory, but a failed filesystem rename
    // must leave the association pointing at the original directory.
    sql: `
      ALTER TABLE todos ADD COLUMN storage_dir TEXT;
      CREATE UNIQUE INDEX idx_todos_storage_dir ON todos(storage_dir)
        WHERE storage_dir IS NOT NULL;
    `,
  },
  {
    version: 16,
    // Drop the `project` concept. The column has been a dead field since the
    // Group/SubTask refactor (the sidebar / filter popover both read from
    // `tags`, never from `project`). Removing the column + index shrinks the
    // todo row and lets the todo.create / todo.update surfaces stop carrying
    // a parameter the UI never surfaced.
    //
    // SQLite 3.35+ supports `ALTER TABLE ... DROP COLUMN` (and bundled
    // better-sqlite3 ships a SQLite new enough); the index goes first so
    // the DROP COLUMN doesn't fail with "indexed column cannot be dropped".
    sql: `
      DROP INDEX IF EXISTS idx_todos_project;
      ALTER TABLE todos DROP COLUMN project;
    `,
  },
  {
    version: 17,
    // Tag catalog — a directory of tag NAMES with a user-chosen colour and
    // a retired_at timestamp for logical "no longer in the active
    // management list" state. Source of truth for:
    //   - tag autocomplete (TagInput popover)
    //   - settings UI tag management list (name + colour + usage count)
    //   - merge / rename / cleanup operations
    //
    // Up to now the only writable tag registry lived in userData config.json
    // (`settings.tags`). That registry could not enumerate names the user
    // had never explicitly registered, so every cleanup / "used by N tasks"
    // query had to walk the entire `tags` table — and was incomplete as
    // soon as an AI tool created a task with a name the user hadn't
    // pre-registered. This migration hoists the directory into the DB so
    // the catalog, the autocomplete, the rename/merge/cleanup flow, and the
    // usage counts all read from one place.
    //
    // Migration body:
    //   1. CREATE TABLE tag_catalog — name is the PRIMARY KEY (case-sensitive;
    //      we keep `工作` and `WORK` distinct — same-name merging is an
    //      explicit user action, not a side effect of migration). retired_at
    //      NULL = active; non-NULL = retired (hidden from the default
    //      management list, shown in a separate "已停用" tab).
    //   2. Seed from settings.tags (if any rows in the legacy registry).
    //      INSERT OR IGNORE so re-running is safe; the catalog is the
    //      destination of truth so we don't clobber already-cataloged rows.
    //      NOTE: the legacy registry lives in userData/config.json — NOT
    //      in this DB. The migration therefore cannot reach it directly.
    //      The import step is implemented as a separate post-migration
    //      pass in src/main/index.ts (settings.tags → tag_catalog), which
    //      runs after openDb returns and is fully idempotent (INSERT OR
    //      IGNORE on name). We deliberately keep that import outside the
    //      migration transaction so the schema step stays deterministic
    //      and doesn't depend on userData being readable from this
    //      process's cwd at upgrade time.
    //   3. Seed from task-applied names in the `tags` table (every distinct
    //      name currently attached to any task, active or not). INSERT OR
    //      IGNORE on name so a pre-existing catalog row wins; new rows
    //      get a placeholder colour (palette-rotated by hash, same default
    //      as TagInput.defaultColorFor) and a NULL retired_at so they
    //      show up in the active management list the moment the upgrade
    //      completes.
    //
    // Re-running safety: every INSERT uses OR IGNORE on the PK (name), so
    // a user who manually bumps schema_meta back to v16 and re-runs v17
    // gets exactly the same end state. There is no UPDATE / DELETE in
    // this migration — no risk of partial state leaking through.
    sql: `
      CREATE TABLE tag_catalog (
        name TEXT PRIMARY KEY,
        color TEXT NOT NULL,
        retired_at INTEGER
      );
      CREATE INDEX idx_tag_catalog_active ON tag_catalog(retired_at);

      -- Backfill from task-applied tag names. The catalog column is
      -- (name PRIMARY KEY, color, retired_at). Names that already
      -- exist in the catalog (e.g. from settings.tags import above,
      -- which runs in a separate post-migration step) keep their
      -- imported colour; new names get a default colour (placeholder
      -- hex; the renderer applies a real palette swatch via
      -- defaultColorFor(name) when the user opens Settings). retired_at
      -- is left NULL — every used-by-some-task name is "active" by
      -- definition at upgrade time.
      INSERT OR IGNORE INTO tag_catalog (name, color, retired_at)
      SELECT DISTINCT tag, '#6B7280', NULL FROM tags;
    `,
  },
  {
    version: 18,
    // Per-task "currently selected document tab" — the renderer-side tab id
    // from DocumentsView (`d:<docId>` for documents, `g:<drawingId>` for
    // drawings). Persisted so switching tasks or restarting the app lands the
    // user back on the tab they last opened, instead of snapping to the
    // default progress tab every time. null = never set; DocumentsView's
    // auto-select effect picks the first tab and writes it back via
    // todo.setSelectedDoc. This is UI state, NOT a content mutation: the
    // dedicated repo method / IPC channel skip the usual updated_at bump +
    // todos broadcast so a tab click never reorders the task list.
    //
    // A nullable ADD COLUMN is safe — no FTS / trigger references todos for
    // this column, and all existing rows default to NULL (current behaviour:
    // first-open auto-select).
    sql: `
      ALTER TABLE todos ADD COLUMN selected_doc_tab TEXT;
    `,
  },
  {
    version: 19,
    // 5 档优先级体系 (very-low / low / medium / high / very-high) 取代旧的
    // 4 档 (none / low / medium / high)。"无优先级"这个状态被移除 —— 用户
    // 必须给每条任务分配一档优先级。
    //
    // 历史数据迁移：
    //   - 旧 'none' 行 → 新 'low'（"低优先级"是 5 档里最弱的一档，最贴近
    //     旧版 "没标优先级 = 不重要" 的语义）。
    //   - 其他档位（low / medium / high）原样保留。
    //   - 排序权重变了：5 档顺序很-低 / 低 / 中 / 高 / 很高；todo 列表
    //     默认"高优先在上"的渲染逻辑由 TodoListPane 端处理，跟 DB 无关。
    //
    // SQLite 不能 ALTER CHECK 约束 —— 沿用 v8 / v14 的"重建表"模式：
    //   1. CREATE todos_new 带新的 priority CHECK；
    //   2. INSERT INTO todos_new SELECT FROM todos，CASE WHEN 把 'none'
    //      → 'low' 一次完成（避免分两步走 + 中间态）；
    //   3. DROP FTS triggers（避免 DROP TABLE 时它们继续 fire，参考 v8
    //      / v14 的注释）；
    //   4. DROP TABLE todos；
    //   5. ALTER TABLE todos_new RENAME TO todos；
    //   6. 重建同名 indexes（被 DROP 一起带走了）；
    //   7. 重建 FTS triggers —— 跟 v14 一样不跑 'rebuild'，避免大库上
    //      首启动 hang 住窗口（v14 注释解释）。
    sql: `
      CREATE TABLE todos_new (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('next','doing','blocked','done','cancelled')),
        priority TEXT NOT NULL CHECK (priority IN ('very-low','low','medium','high','very-high')),
        due_at INTEGER,
        body_path TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        done_at INTEGER,
        parent_id TEXT,
        archived_at INTEGER,
        deleted_at INTEGER,
        progress INTEGER NOT NULL DEFAULT 0,
        planned_for TEXT,
        storage_dir TEXT,
        selected_doc_tab TEXT,
        FOREIGN KEY (parent_id) REFERENCES todos(id) ON DELETE SET NULL
      );

      INSERT INTO todos_new (id, title, status, priority, due_at, body_path, body,
                             created_at, updated_at, done_at, parent_id, archived_at,
                             deleted_at, progress, planned_for, storage_dir, selected_doc_tab)
      SELECT id, title, status,
             CASE priority WHEN 'none' THEN 'low' ELSE priority END,
             due_at, body_path, body,
             created_at, updated_at, done_at, parent_id, archived_at, deleted_at,
             progress, planned_for, storage_dir, selected_doc_tab
      FROM todos;

      DROP TRIGGER IF EXISTS todos_fts_insert;
      DROP TRIGGER IF EXISTS todos_fts_delete;
      DROP TRIGGER IF EXISTS todos_fts_update;

      DROP TABLE todos;
      ALTER TABLE todos_new RENAME TO todos;

      CREATE INDEX idx_todos_status ON todos(status);
      CREATE INDEX idx_todos_due_at ON todos(due_at);
      CREATE INDEX idx_todos_updated_at ON todos(updated_at DESC);
      CREATE INDEX idx_todos_parent ON todos(parent_id);
      CREATE INDEX idx_todos_archived ON todos(archived_at);
      CREATE INDEX idx_todos_deleted ON todos(deleted_at);
      CREATE INDEX idx_todos_planned_for ON todos(planned_for);
      CREATE UNIQUE INDEX idx_todos_storage_dir ON todos(storage_dir)
        WHERE storage_dir IS NOT NULL;

      CREATE TRIGGER todos_fts_insert AFTER INSERT ON todos BEGIN
        INSERT INTO todos_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
      END;
      CREATE TRIGGER todos_fts_delete AFTER DELETE ON todos BEGIN
        INSERT INTO todos_fts(todos_fts, rowid, title, body) VALUES('delete', old.rowid, old.title, old.body);
      END;
      CREATE TRIGGER todos_fts_update AFTER UPDATE ON todos BEGIN
        INSERT INTO todos_fts(todos_fts, rowid, title, body) VALUES('delete', old.rowid, old.title, old.body);
        INSERT INTO todos_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
      END;
    `,
  },
  {
    version: 20,

    sql: `
      ALTER TABLE conversations ADD COLUMN permission_preset TEXT;
    `,
  },
  {
    version: 21,
    // 文档以文件为准：`task_documents` 这张「文档索引表」被删除。
    //
    // 为什么:标签和文件名是同一个东西(除了 progress.md)，所以「这个任务有
    // 哪些文档」问文件系统就够了。DB 再存一份映射，两份数据迟早不一致，
    // 而且不一致的时候没人知道该信谁。DB 里留着的是**用户明确说过不属于文档**
    // 的两类东西，它们各有归属表：
    //   - 链接 → 新的 todo_links
    //   - 附件 → 早就有的 inbox_attachments(不需要迁移)
    //
    // 迁移步骤(顺序重要，全程一个事务):
    //   1. 建 todo_links，先把 kind='link' 的行原样搬过去 —— 这一步
    //      必须在 DROP TABLE 之前，否则链接连同 todo 一起消失。
    //   2. 重建 document_versions：旧的 document_id 外键指向
    //      task_documents(id)，表一 DROP 版本历史就查不到了。新的版本行改用
    //      (todo_id, file_name) 作为身份 —— 文件名才是文档的稳定身份。
    //      file_name 由 title 推导:progress → progress.md，其余 → {title}.md。
    //      映射不出来的孤儿版本行(文档行已被外部删掉)直接丢弃:没有 todo 就
    //      无法确定归属，SQL 迁移里也不打日志。
    //   3. DROP task_documents。
    //
    // 注意 openDb() 在整个迁移阶段把 foreign_keys 关掉了，所以 DROP TABLE
    // 不会级联删掉 document_versions —— 这正是必须**先**重建版本表的原因。
    sql: `
      CREATE TABLE todo_links (
        id TEXT PRIMARY KEY,
        todo_id TEXT NOT NULL,
        title TEXT,
        url TEXT NOT NULL,
        description TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (todo_id) REFERENCES todos(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_todo_links_todo ON todo_links(todo_id);

      INSERT INTO todo_links (id, todo_id, title, url, description, created_at, updated_at)
      SELECT id, todo_id, title, url, description, created_at, updated_at
      FROM task_documents
      WHERE kind = 'link';

      CREATE TABLE document_versions_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        todo_id TEXT NOT NULL,
        file_name TEXT NOT NULL,
        content TEXT NOT NULL,
        saved_at INTEGER NOT NULL
      );

      INSERT INTO document_versions_new (todo_id, file_name, content, saved_at)
      SELECT d.todo_id,
             CASE WHEN d.kind = 'progress' THEN 'progress.md' ELSE d.title || '.md' END,
             v.content,
             v.saved_at
      FROM document_versions v
      JOIN task_documents d ON d.id = v.document_id;

      DROP TABLE document_versions;
      ALTER TABLE document_versions_new RENAME TO document_versions;
      CREATE INDEX idx_doc_versions_doc ON document_versions(todo_id, file_name, saved_at DESC);

      DROP TABLE task_documents;
    `,
  },
  {
    version: 23,
    sql: '',
    run(db) {
      const columns = db.prepare('PRAGMA table_info(document_versions)').all() as Array<{ name: string }>;
      if (columns.some((column) => column.name === 'todo_id') &&
          columns.some((column) => column.name === 'file_name')) return;
      if (!columns.some((column) => column.name === 'document_id')) {
        throw new Error('Unsupported document_versions schema: cannot safely migrate document history');
      }
      const legacy = MIGRATIONS.find((migration) => migration.version === 21)!;
      db.exec(legacy.sql
        .replace('CREATE TABLE todo_links (', 'CREATE TABLE IF NOT EXISTS todo_links (')
        .replace('CREATE INDEX idx_todo_links_todo', 'CREATE INDEX IF NOT EXISTS idx_todo_links_todo')
        .replace('INSERT INTO todo_links (', 'INSERT OR IGNORE INTO todo_links ('));
    },
  },
  { version: 24, sql: '', run: migrateFileDocuments },
  { version: 25, sql: '', run: db => {
    const columns = db.prepare('PRAGMA table_info(conversations)').all() as Array<{ name: string }>;
    if (!columns.some(column => column.name === 'automation_id')) db.exec('ALTER TABLE conversations ADD COLUMN automation_id TEXT');
    db.exec('CREATE INDEX IF NOT EXISTS idx_conversations_automation ON conversations(automation_id)');
  } },
  { version: 26, sql: '', run: db => {
    const columns = db.prepare('PRAGMA table_info(todos)').all() as Array<{ name: string }>;
    if (!columns.some(column => column.name === 'metadata_json')) db.exec("ALTER TABLE todos ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}'");
  } },
  { version: 27, sql: '', run: db => {
    const columns = db.prepare('PRAGMA table_info(todos)').all() as Array<{ name: string }>;
    if (!columns.some(column => column.name === 'kind')) {
      db.exec("ALTER TABLE todos ADD COLUMN kind TEXT NOT NULL DEFAULT 'task' CHECK (kind IN ('task', 'group'))");
    }
  } },
  { version: 28, sql: '', run: db => {
    const columns = db.prepare('PRAGMA table_info(conversations)').all() as Array<{ name: string }>;
    if (!columns.some(column => column.name === 'todo_id')) {
      db.exec('ALTER TABLE conversations ADD COLUMN todo_id TEXT REFERENCES todos(id) ON DELETE SET NULL');
    }
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_todo ON conversations(todo_id) WHERE todo_id IS NOT NULL');
  } },
  // v29 原本在这里建 `link_applications` 表。v34 把应用链接配置搬去了
  // 配置文件，这张表退休了 —— 新库不再创建它。老库里的表由 v34 处理。
  { version: 29, sql: '', run: db => {
    // 表可能已经不在了（v36 退休了它；修复路径也可能从 v21 重放）——
    // 没有表就没什么可补的列。
    const table = db.prepare<[], { name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'todo_links'",
    ).get();
    if (!table) return;
    const columns = db.prepare('PRAGMA table_info(todo_links)').all() as Array<{ name: string }>;
    if (!columns.some(column => column.name === 'app_link_json')) db.exec('ALTER TABLE todo_links ADD COLUMN app_link_json TEXT');
  } },
  // v30 must stay replayable: the repair path rewinds schema_meta to an
  // older version while keeping the physical tables, so the column may
  // already exist. An unconditional ALTER aborts the whole migration chain
  // with "duplicate column name" — same guard as v26/v27.
  { version: 30, sql: '', run: db => {
    const columns = db.prepare('PRAGMA table_info(todos)').all() as Array<{ name: string }>;
    if (!columns.some(column => column.name === 'cancelled_at')) {
      db.exec('ALTER TABLE todos ADD COLUMN cancelled_at INTEGER');
    }
    db.exec(`UPDATE todos SET cancelled_at = updated_at
      WHERE kind = 'task' AND status = 'cancelled' AND cancelled_at IS NULL`);
  } },
  { version: 31, sql: `
    UPDATE todos SET done_at = updated_at
    WHERE kind = 'task' AND status = 'done' AND done_at IS NULL;
  ` },
  // v32: 正文历史归 Git。content_versions 只是正文快照的副本 —— 每次保存都会
  // 提交进 todos/ 的 git 仓库，历史比这张表更全。这张表已经没有任何代码读写，
  // 直接退休。表内数据全是空正文的壳，丢掉不损失用户内容。
  { version: 32, sql: 'DROP TABLE IF EXISTS content_versions;' },
  // v33: 退休没有任何代码读写的死表。
  //
  // link_index —— 早期用来记「文档之间的引用」的关联表，正文关系早已由
  //   todo_links / 文档目录推导，没有任何写入点。
  // ai_memory —— AI 记忆的早期设计，AI 侧早已改用配置文件 + 记忆文件，
  //   表里没有任何行。
  // ai_cost_log —— 成本统计的早期设计，AI 侧不再写这张表，表里没有任何行。
  // memos —— 备忘录的早期设计，从未成为产品实体（见 AGENTS.md 的产品词汇）。
  //
  // 这几张表都是「建了但没人用」：查遍 src/ 与 tests/ 只有建表语句本身。
  // 留着它们只会让人以为这些功能还在用。数据本身为空，丢掉不损失内容。
  { version: 33, sql: `
    DROP TABLE IF EXISTS link_index;
    DROP TABLE IF EXISTS ai_memory;
    DROP TABLE IF EXISTS ai_cost_log;
    DROP TABLE IF EXISTS memos;
  ` },
  // v34: 应用链接配置（应用 + 模板定义 + 置顶/最近使用）从 SQLite 搬进
  // 配置文件（config.json）。这张表装的是「应用配置」，不是任务数据 ——
  // 任务里的链接实例走 todo.json，不在这张表里。
  //
  // 迁移分两步，跨存储边界：
  //   1. 这里（迁移期）把旧行导出成一份归档 JSON，写在数据目录的
  //      `migration-backups/` 下，然后删表。
  //   2. bootstrap 阶段（src/main/index.ts）读那份归档，并进 config.json，
  //      成功后删掉归档。
  //
  // 为什么不在迁移里直接写 config.json：写配置文件需要 SettingsStore 的
  // 上下文（路径在 userData），而 openDb() 里没有它。归档让这两个阶段
  // 解耦，也让崩溃后可以重试 —— 归档还在就再并一次（按 ID 去重，幂等）。
  { version: 34, sql: '', run: db => exportLegacyLinkApps(db) },
  // v35: 标签目录（名称 + 颜色 + 停用状态）从 SQLite 搬进配置文件
  // （config.json）。这张表装的是「用户配置」，不是任务数据 —— 任务身上的
  // 标签关联住在 `tags` 表里，跟着任务本体一起搬到 todo.json。
  //
  // 迁移同样分两步（理由同 v34）：
  //   1. 这里把旧行导出成 `migration-backups/tag-catalog-v35.json`，然后删表。
  //   2. bootstrap 阶段读归档，并进 config.json 的 `tags` 字段，成功后删归档。
  { version: 35, sql: '', run: db => exportLegacyTagCatalog(db) },
  // v36: 任务子数据（链接 / 附件 / 进展时间线）从 SQLite 搬进任务目录的
  // todo.json。这三组数据是**任务数据** —— 跟着任务目录走，改名时一起搬，
  // 备份时一起被拷走。
  //
  // 迁移分两步（理由同 v34 / v35）：
  //   1. 这里把三张旧表导出成 `migration-backups/task-children-v36.json`，
  //      然后删表。
  //   2. bootstrap 阶段读归档，解析任务目录，并进 todo.json，成功后删归档。
  { version: 36, sql: '', run: db => exportLegacyTaskChildren(db) },
  // v37: 任务数据（todos 表 + tags 表）从 SQLite 搬进任务目录的 todo.json。
  //
  // 任务此后再没有「数据库行」这个形态 —— 一条任务 = 一个任务目录 + 一份
  // todo.json（字段 + 标签 + 链接 + 附件 + 进展时间线 + 文档 UUID 清单）。
  //
  // 迁移分两步（理由同 v34 / v35 / v36）：
  //   1. 这里把两张表导出成 `migration-backups/tasks-v37.json`，然后删表
  //      （连带 todos_fts —— 它的正文镜像已经随任务搬进文件）。
  //   2. bootstrap 阶段读归档，解析/创建任务目录，并进 todo.json，成功后删归档。
  //
  // 注意：删掉 todos 表之后，`conversations.todo_id` 的外键目标就没了 ——
  // conversations 表在下面一并重建，去掉那个外键（列保留，它只是个 id）。
  { version: 37, sql: '', run: db => {
    exportLegacyTaskRows(db);
    // conversations.todo_id 原本 REFERENCES todos(id) ON DELETE SET NULL。
    // todos 表退休后这个外键无处可指 —— 重建 conversations，去掉外键，
    // 列本身保留（它存的只是一个任务 id，删任务时由应用层清理）。
    const columns = db.prepare('PRAGMA table_info(conversations)').all() as Array<{
      name: string;
      notnull: number;
      dflt_value: string | null;
    }>;
    const hasTodoId = columns.some((column) => column.name === 'todo_id');
    if (!hasTodoId) return;
    const todoIdColumn = columns.find((column) => column.name === 'todo_id')!;
    const declaration = todoIdColumn.notnull
      ? `todo_id TEXT NOT NULL DEFAULT ''`
      : `todo_id TEXT DEFAULT NULL`;
    db.exec(`
      CREATE TABLE conversations_new (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        archived INTEGER NOT NULL DEFAULT 0,
        permission_preset TEXT,
        automation_id TEXT,
        ${declaration}
      );
      INSERT INTO conversations_new (id, title, created_at, updated_at, archived,
                                    permission_preset, automation_id, todo_id)
      SELECT id, title, created_at, updated_at, archived,
             permission_preset, automation_id, todo_id
      FROM conversations;
      DROP TABLE conversations;
      ALTER TABLE conversations_new RENAME TO conversations;
      CREATE INDEX IF NOT EXISTS idx_conversations_updated ON conversations(updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_conversations_archived ON conversations(archived);
      CREATE INDEX IF NOT EXISTS idx_conversations_automation ON conversations(automation_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_todo ON conversations(todo_id)
        WHERE todo_id IS NOT NULL AND todo_id <> '';
    `);
  } },
  // v38：对话列表从 SQLite 搬进 ai-workspace 的 conversation.json。
  //
  // 这是最后一张业务表 —— 搬完之后库里只剩 schema_meta，整个库文件可以在
  // bootstrap 阶段删掉。1.1.0 起新装根本不会创建库文件（见 src/main/index.ts：
  // 只有检测到遗留 db.sqlite 才会打开它）。
  //
  // 两阶段迁移同 v34 / v35 / v36 / v37：
  //   1. 这里把 conversations 表导出成
  //      `migration-backups/conversations-v38.json`，然后删表。
  //   2. bootstrap 阶段读归档 → 写进工作区 → 删归档。
  { version: 38, sql: '', run: db => {
    exportLegacyConversations(db);
  } },
];

// Some previously shipped databases reached v22 while retaining the v20
// document tables. A higher version must not hide an incompatible structure.
export interface DbHandle {
  db: Database.Database;
  close(): void;
}

/** 迁移链的头部版本 —— `openDb()` 跑完后 schema_meta 里的值。
 *  测试用它断言"升到了最新"而不硬编码数字（否则每加一条 migration 都得
 *  改测试，之前就是这么过期的）。 */
export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]!.version;

export function openDb(filePath: string): DbHandle {
  mkdirSync(dirname(filePath), { recursive: true });
  const db = new Database(filePath);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  // Disable FK enforcement for the migration phase so a rebuild migration
  // (which DROPs + recreates tables referenced by FKs, e.g. the v8 todos
  // rebuild) doesn't cascade-delete child rows. PRAGMA foreign_keys is a
  // no-op inside a transaction, so it must be set here — outside the
  // per-migration transactions below. Re-enabled once migrations complete.
  db.pragma('foreign_keys = OFF');

  // Fresh DB has no schema_meta; the query fails with "no such table" until
  // the first migration creates it. Treat any error as v0 and let the loop
  // below run all migrations.
  let currentVersion: number;
  try {
    const row = db
      .prepare<[], { version: number | null }>('SELECT MAX(version) as version FROM schema_meta')
      .get();
    currentVersion = row?.version ?? 0;
  } catch {
    currentVersion = 0;
  }

  try {
    for (const m of MIGRATIONS) {
      if (m.version > currentVersion) {
        const tx = db.transaction(() => {
          db.exec(m.sql);
          m.run?.(db);
          db.prepare('INSERT OR REPLACE INTO schema_meta(version) VALUES (?)').run(m.version);
        });
        tx();
      }
    }
  } catch (error) {
    // A failed migration leaves the connection open, and the caller cannot
    // close a handle it never received. Close here so the original error
    // surfaces instead of a later "resource busy" while deleting the file.
    db.close();
    throw error;
  }
  // Re-enable FK enforcement for normal runtime now that migrations are done.
  db.pragma('foreign_keys = ON');

  // close() is idempotent: the data-migration path closes the DB early, and
  // before-quit calls close() again — double-close on better-sqlite3 throws.
  let closed = false;
  return {
    db,
    close() {
      if (closed) return;
      closed = true;
      db.close();
    },
  };
}

/** Generate a new ULID. Exposed for tests and the repo. */
export { newId };
