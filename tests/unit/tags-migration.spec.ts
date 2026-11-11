// v35 迁移：`tag_catalog` 表退休，标签目录搬进配置文件。
//
// 迁移分两段（跨存储边界）：
//   1. 迁移期把旧行导出成 `migration-backups/tag-catalog-v35.json`，删表。
//   2. bootstrap 期读归档并进 config.json，成功后删归档。
//
// 这里钉住两段的行为：导出内容完整、表真的没了、归档能被并进配置文件、
// 坏行不拖垮整批、以及重复并入不会产生重复条目（幂等）。

import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, LATEST_SCHEMA_VERSION } from '../../src/main/db/schema';
import {
  legacyTagCatalogArchivePath,
  readLegacyTagCatalogArchive,
} from '../../src/main/db/tag-legacy';
import { importLegacyTagCatalog } from '../../src/main/tags/tag-service';
import { SettingsStore } from '../../src/main/settings/store';

describe('v35 retires the tag_catalog table', () => {
  it('exports the legacy rows, drops the table, and moves them into the config file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'todo-tags-v35-'));
    try {
      // 一张只到 v34 的老库：表在、行在。
      const legacy = new Database(join(dir, 'legacy.db'));
      legacy.exec(`
        CREATE TABLE schema_meta (version INTEGER PRIMARY KEY);
        INSERT INTO schema_meta(version) VALUES (34);
        CREATE TABLE tag_catalog (
          name TEXT PRIMARY KEY,
          color TEXT NOT NULL,
          retired_at INTEGER
        );
      `);
      legacy
        .prepare('INSERT INTO tag_catalog(name, color, retired_at) VALUES (?, ?, ?)')
        .run('工作', '#112233', null);
      legacy
        .prepare('INSERT INTO tag_catalog(name, color, retired_at) VALUES (?, ?, ?)')
        .run('旧标签', '#445566', 1700000000000);
      legacy.close();

      // 迁移期：导出 + 删表。
      const migrated = openDb(join(dir, 'legacy.db'));
      try {
        expect(
          migrated.db
            .prepare<[], { name: string }>(
              "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tag_catalog'",
            )
            .all(),
        ).toEqual([]);
        expect(migrated.db.prepare('SELECT MAX(version) AS version FROM schema_meta').get()).toEqual({
          version: LATEST_SCHEMA_VERSION,
        });
      } finally {
        migrated.close();
      }

      // 归档存在且内容完整（含停用时间戳）。
      const archivePath = legacyTagCatalogArchivePath(dir);
      expect(existsSync(archivePath)).toBe(true);
      const rows = readLegacyTagCatalogArchive(dir);
      expect(rows).toHaveLength(2);
      expect(rows.find((row) => row.name === '工作')).toEqual({
        name: '工作',
        color: '#112233',
        retired_at: null,
      });
      expect(rows.find((row) => row.name === '旧标签')!.retired_at).toBe(1700000000000);

      // bootstrap 期：并进配置文件。
      const settingsDir = mkdtempSync(join(tmpdir(), 'todo-tags-cfg-'));
      try {
        const settings = new SettingsStore(settingsDir);
        expect(importLegacyTagCatalog(settings, rows)).toBe(2);
        const stored = settings.getTagCatalog();
        expect(stored.map((entry) => entry.name)).toEqual(['工作', '旧标签']);
        expect(stored[0]).toEqual({ name: '工作', color: '#112233', retiredAt: null });
        expect(stored[1]!.retiredAt).toBe(1700000000000);

        // 真的落盘了 —— 重开一个 store 还在。
        expect(new SettingsStore(settingsDir).getTagCatalog()).toHaveLength(2);

        // 幂等：再并一次不会产生重复条目。
        expect(importLegacyTagCatalog(settings, rows)).toBe(0);
        expect(settings.getTagCatalog()).toHaveLength(2);
      } finally {
        rmSync(settingsDir, { recursive: true, force: true });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not create the table on a fresh database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'todo-tags-fresh-'));
    try {
      const handle = openDb(join(dir, 'fresh.db'));
      try {
        expect(
          handle.db
            .prepare<[], { name: string }>(
              "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tag_catalog'",
            )
            .all(),
        ).toEqual([]);
        // 没有旧数据 → 不会有归档。
        expect(existsSync(legacyTagCatalogArchivePath(dir))).toBe(false);
      } finally {
        handle.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps a malformed legacy row out of the config file without losing the good ones', () => {
    const dir = mkdtempSync(join(tmpdir(), 'todo-tags-bad-'));
    try {
      const legacy = new Database(join(dir, 'legacy.db'));
      legacy.exec(`
        CREATE TABLE schema_meta (version INTEGER PRIMARY KEY);
        INSERT INTO schema_meta(version) VALUES (34);
        CREATE TABLE tag_catalog (
          name TEXT PRIMARY KEY,
          color TEXT NOT NULL,
          retired_at INTEGER
        );
        INSERT INTO tag_catalog VALUES ('好标签', '#123456', NULL);
        INSERT INTO tag_catalog VALUES ('   ', '#123456', NULL);
      `);
      legacy.close();
      openDb(join(dir, 'legacy.db')).close();

      const settingsDir = mkdtempSync(join(tmpdir(), 'todo-tags-bad-cfg-'));
      try {
        const settings = new SettingsStore(settingsDir);
        // 坏行被丢掉，好行留下 —— 不能因为一条脏数据把整批目录丢掉。
        expect(importLegacyTagCatalog(settings, readLegacyTagCatalogArchive(dir))).toBe(1);
        expect(settings.getTagCatalog().map((entry) => entry.name)).toEqual(['好标签']);
      } finally {
        rmSync(settingsDir, { recursive: true, force: true });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('drops a hand-edited broken entry from the config file but keeps the rest', () => {
    const settingsDir = mkdtempSync(join(tmpdir(), 'todo-tags-broken-cfg-'));
    try {
      const settings = new SettingsStore(settingsDir);
      settings.setTagCatalog([
        { name: '好的', color: '#123456', retiredAt: null },
        { name: '', color: '#123456', retiredAt: null },
      ]);
      // 配置文件被手改过 → 坏项丢掉，其余保留，整个配置仍然可用。
      const reloaded = new SettingsStore(settingsDir).getTagCatalog();
      expect(reloaded.map((entry) => entry.name)).toEqual(['好的']);
    } finally {
      rmSync(settingsDir, { recursive: true, force: true });
    }
  });
});
