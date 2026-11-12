// 迁移收尾：退休遗留库里的死表，然后让库文件消失。
//
// 契约：
//   - schema_meta 与 SQLite 自带的内部表（sqlite_*）不动
//   - 空表直接 DROP（memo_attachments 就是这种：全代码库零引用）
//   - 有行的表先导出到 migration-backups/leftover-tables-v38.json 再 DROP
//   - 幂等：再来一次没有表可删

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { retireLegacyTables } from '../../src/main/db/legacy-db-cleanup';
import { openDb } from '../../src/main/db/schema';

describe('遗留表退休', () => {
  let dir: string;
  let db: Database.Database;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'todo-list-retire-'));
    db = new Database(join(dir, 'db.sqlite'));
    db.exec('CREATE TABLE schema_meta (version INTEGER)');
    db.exec('INSERT INTO schema_meta(version) VALUES (38)');
  });

  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('删掉死表并保留 schema_meta', () => {
    db.exec('CREATE TABLE memo_attachments (id TEXT PRIMARY KEY, memo_id TEXT)');

    const result = retireLegacyTables(db, dir);

    expect(result.dropped).toEqual(['memo_attachments']);
    expect(result.exported).toEqual([]);
    expect(result.backupPath).toBeNull();
    const tables = db
      .prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map(row => row.name);
    expect(tables).toContain('schema_meta');
    expect(tables).not.toContain('memo_attachments');
  });

  it('有行的表先导出再删', () => {
    db.exec('CREATE TABLE memo_attachments (id TEXT PRIMARY KEY, memo_id TEXT)');
    db.prepare('INSERT INTO memo_attachments(id, memo_id) VALUES (?, ?)').run('a1', 'm1');

    const result = retireLegacyTables(db, dir);

    expect(result.dropped).toEqual(['memo_attachments']);
    expect(result.exported).toEqual(['memo_attachments']);
    expect(result.backupPath).not.toBeNull();
    expect(existsSync(result.backupPath!)).toBe(true);
    const backup = JSON.parse(readFileSync(result.backupPath!, 'utf8'));
    expect(backup.memo_attachments).toEqual([{ id: 'a1', memo_id: 'm1' }]);
  });

  it('忽略 SQLite 内部表', () => {
    db.exec('CREATE TABLE AUTOINCREMENT_TABLE (id INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT)');
    db.exec('INSERT INTO AUTOINCREMENT_TABLE(v) VALUES (\'x\')');
    db.exec('DROP TABLE AUTOINCREMENT_TABLE');

    const result = retireLegacyTables(db, dir);

    expect(result.dropped).not.toContain('sqlite_sequence');
    const tables = db
      .prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map(row => row.name);
    expect(tables).toContain('sqlite_sequence');
  });

  it('幂等：第二次没有表可删', () => {
    db.exec('CREATE TABLE memo_attachments (id TEXT PRIMARY KEY)');

    const first = retireLegacyTables(db, dir);
    const second = retireLegacyTables(db, dir);

    expect(first.dropped).toEqual(['memo_attachments']);
    expect(second.dropped).toEqual([]);
    expect(second.exported).toEqual([]);
  });

  it('跑完真实迁移链后，残留死表会被退休，库文件可以删掉', () => {
    // 复现 v1.1.0 的真实升级场景：老库跑完整迁移链之后，
    // memo_attachments（v33 漏掉的死表）还在，库文件删不掉。
    const legacyPath = join(dir, 'legacy.sqlite');
    const legacy = openDb(legacyPath);
    legacy.db.exec('CREATE TABLE memo_attachments (id TEXT PRIMARY KEY, memo_id TEXT)');
    legacy.close();

    const reopened = openDb(legacyPath);
    const result = retireLegacyTables(reopened.db, dir);
    const tables = reopened.db
      .prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map(row => row.name);
    reopened.close();

    expect(result.dropped).toEqual(['memo_attachments']);
    expect(tables.filter(name => name !== 'schema_meta' && !name.startsWith('sqlite_'))).toEqual([]);
  });
});
