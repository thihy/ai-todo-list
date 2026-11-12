// 单测里造一张「老形状」的 SQLite 库。
//
// v37 起 todos 表退休了 —— 迁移链里排在 v37 之前的那些迁移（v21 / v24 …）
// 仍然要读它，所以要测它们就必须手工铺一张旧库，而不是把新库往回拨。
//
// 这份 DDL 按 version 调整形状：
//   - v15 起有 storage_dir
//   - v18 起有 selected_doc_tab
//   - v21 之前有 task_documents + 旧形状的 document_versions（document_id）
//   - v21 起 document_versions 变成 (todo_id, file_name, content)

import Database from 'better-sqlite3';

export interface LegacyDbOptions {
  /** 造完之后顺手插一行 todos。 */
  todo?: {
    id: string;
    title: string;
    storageDir?: string | null;
    createdAt?: number;
    updatedAt?: number;
    doneAt?: number | null;
    status?: string;
  };
}

/**
 * 铺一张 version 形状的老库，返回打开的连接（调用方负责 close）。
 */
export function seedLegacyDb(
  filePath: string,
  version: number,
  options: LegacyDbOptions = {},
): Database.Database {
  const handle = new Database(filePath);
  handle.pragma('foreign_keys = OFF');

  const storageDirColumn = version >= 15 ? 'storage_dir TEXT,' : '';
  const selectedTabColumn = version >= 18 ? 'selected_doc_tab TEXT,' : '';

  handle.exec(`
    CREATE TABLE schema_meta (version INTEGER PRIMARY KEY);
    CREATE TABLE todos (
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
      planned_for INTEGER,
      ${storageDirColumn}
      ${selectedTabColumn}
      kind TEXT NOT NULL DEFAULT 'task' CHECK (kind IN ('task', 'group')),
      metadata_json TEXT NOT NULL DEFAULT '{}',
      FOREIGN KEY (parent_id) REFERENCES todos(id) ON DELETE SET NULL
    );
    CREATE TABLE tags (todo_id TEXT NOT NULL, tag TEXT NOT NULL, PRIMARY KEY(todo_id, tag));
    CREATE TABLE progress_log (id TEXT PRIMARY KEY, todo_id TEXT NOT NULL, percent INTEGER NOT NULL, note TEXT, created_at INTEGER NOT NULL);
    CREATE TABLE drawings (id TEXT PRIMARY KEY, todo_id TEXT NOT NULL, title TEXT, path TEXT NOT NULL, thumb_path TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE inbox_attachments (id TEXT PRIMARY KEY, todo_id TEXT NOT NULL, file_path TEXT NOT NULL, mime TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE ai_memory (id TEXT PRIMARY KEY, kind TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL, source_invocation_id TEXT);
    CREATE TABLE ai_cost_log (id INTEGER PRIMARY KEY AUTOINCREMENT, invocation_id TEXT NOT NULL, skill_id TEXT NOT NULL, model TEXT NOT NULL, duration_ms INTEGER NOT NULL, tokens_in INTEGER, tokens_out INTEGER, cost_usd REAL NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE conversations (id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived INTEGER NOT NULL DEFAULT 0${version >= 20 ? ', permission_preset TEXT' : ''});
    CREATE TABLE content_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, todo_id TEXT NOT NULL, body TEXT NOT NULL, saved_at INTEGER NOT NULL);
    CREATE TABLE link_index (from_id TEXT NOT NULL, to_id TEXT NOT NULL, kind TEXT NOT NULL, PRIMARY KEY(from_id, to_id, kind));
    CREATE VIRTUAL TABLE todos_fts USING fts5(title, body, content='todos', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2');
    CREATE TRIGGER todos_fts_insert AFTER INSERT ON todos BEGIN INSERT INTO todos_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body); END;
    CREATE TRIGGER todos_fts_delete AFTER DELETE ON todos BEGIN INSERT INTO todos_fts(todos_fts, rowid, title, body) VALUES('delete', old.rowid, old.title, old.body); END;
    CREATE TRIGGER todos_fts_update AFTER UPDATE ON todos BEGIN INSERT INTO todos_fts(todos_fts, rowid, title, body) VALUES('delete', old.rowid, old.title, old.body); INSERT INTO todos_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body); END;
  `);

  if (version < 21) {
    // v21 之前：文档索引表 + 按 document_id 寻址的版本表。
    handle.exec(`
      CREATE TABLE task_documents (id TEXT PRIMARY KEY, todo_id TEXT NOT NULL, kind TEXT NOT NULL,
        title TEXT, url TEXT, description TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE document_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, document_id TEXT NOT NULL,
        content TEXT NOT NULL, saved_at INTEGER NOT NULL);
    `);
  } else {
    // v21 起：版本按 (todo_id, file_name) 寻址。
    handle.exec(`
      CREATE TABLE document_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, todo_id TEXT NOT NULL,
        file_name TEXT NOT NULL, content TEXT NOT NULL, saved_at INTEGER NOT NULL);
    `);
  }

  handle.prepare('INSERT OR REPLACE INTO schema_meta(version) VALUES (?)').run(version);

  if (options.todo) {
    const todo = options.todo;
    const columns = version >= 15
      ? 'id, title, status, priority, body_path, created_at, updated_at, done_at, storage_dir'
      : 'id, title, status, priority, body_path, created_at, updated_at, done_at';
    const values = version >= 15
      ? [todo.id, todo.title, todo.status ?? 'next', 'none', 'a.md', todo.createdAt ?? 1, todo.updatedAt ?? 1, todo.doneAt ?? null, todo.storageDir ?? null]
      : [todo.id, todo.title, todo.status ?? 'next', 'none', 'a.md', todo.createdAt ?? 1, todo.updatedAt ?? 1, todo.doneAt ?? null];
    handle
      .prepare(`INSERT INTO todos (${columns}) VALUES (${columns.split(',').map(() => '?').join(',')})`)
      .run(...values);
  }

  return handle;
}
