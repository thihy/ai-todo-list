// v34 迁移：`link_applications` 表退休，应用链接配置搬进配置文件。
//
// 迁移分两段（跨存储边界）：
//   1. 迁移期把旧行导出成 `migration-backups/link-applications-v34.json`，删表。
//   2. bootstrap 期读归档并进 config.json，成功后删归档。
//
// 这里钉住两段的行为：导出内容完整、表真的没了、归档能被并进配置文件、
// 以及重复并入不会产生重复配置（幂等）。

import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, LATEST_SCHEMA_VERSION } from '../../src/main/db/schema';
import {
  legacyLinkAppArchivePath,
  readLegacyLinkAppArchive,
} from '../../src/main/db/link-app-legacy';
import { importLegacyLinkApps } from '../../src/main/settings/link-app-store';
import { SettingsStore } from '../../src/main/settings/store';
import { APP_LINK_PRESETS } from '../../src/shared/app-links';

const app = APP_LINK_PRESETS[0]!;

describe('v34 retires the link_applications table', () => {
  it('exports the legacy rows, drops the table, and moves them into the config file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'todo-link-apps-v34-'));
    try {
      // 一张只到 v33 的老库：表在、行在。
      const legacy = new Database(join(dir, 'legacy.db'));
      legacy.exec(`
        CREATE TABLE schema_meta (version INTEGER PRIMARY KEY);
        INSERT INTO schema_meta(version) VALUES (33);
        CREATE TABLE link_applications (
          id TEXT PRIMARY KEY, config_json TEXT NOT NULL,
          pinned INTEGER NOT NULL DEFAULT 0, last_used_at INTEGER, created_at INTEGER NOT NULL
        );
      `);
      legacy
        .prepare(
          'INSERT INTO link_applications(id, config_json, pinned, last_used_at, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(
          'legacy-app',
          JSON.stringify(app),
          1,
          1700000000000,
          1,
        );
      legacy.close();

      // 迁移期：导出 + 删表。
      const migrated = openDb(join(dir, 'legacy.db'));
      try {
        expect(
          migrated.db
            .prepare<[], { name: string }>(
              "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'link_applications'",
            )
            .all(),
        ).toEqual([]);
        expect(migrated.db.prepare('SELECT MAX(version) AS version FROM schema_meta').get()).toEqual({
          version: LATEST_SCHEMA_VERSION,
        });
      } finally {
        migrated.close();
      }

      // 归档存在且内容完整。
      const archivePath = legacyLinkAppArchivePath(dir);
      expect(existsSync(archivePath)).toBe(true);
      const rows = readLegacyLinkAppArchive(dir);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.id).toBe('legacy-app');
      expect(JSON.parse(rows[0]!.config_json).name).toBe(app.name);
      expect(rows[0]!.pinned).toBe(1);
      expect(rows[0]!.last_used_at).toBe(1700000000000);

      // bootstrap 期：并进配置文件。
      const settingsDir = mkdtempSync(join(tmpdir(), 'todo-link-apps-cfg-'));
      try {
        const settings = new SettingsStore(settingsDir);
        expect(importLegacyLinkApps(settings, rows)).toBe(1);
        const stored = settings.getLinkApplications();
        expect(stored).toHaveLength(1);
        // 应用 ID 以配置自身为准（老表行主键只是去重用的）。
        expect(stored[0]!.id).toBe(app.id);
        expect(stored[0]!.pinned).toBe(true);
        expect(stored[0]!.lastUsedAt).toBe(1700000000000);
        expect(stored[0]!.templates).toHaveLength(app.templates.length);

        // 真的落盘了 —— 重开一个 store 还在。
        expect(new SettingsStore(settingsDir).getLinkApplications()).toHaveLength(1);

        // 幂等：再并一次不会产生重复配置。
        expect(importLegacyLinkApps(settings, rows)).toBe(0);
        expect(settings.getLinkApplications()).toHaveLength(1);
      } finally {
        rmSync(settingsDir, { recursive: true, force: true });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not create the table on a fresh database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'todo-link-apps-fresh-'));
    try {
      const handle = openDb(join(dir, 'fresh.db'));
      try {
        expect(
          handle.db
            .prepare<[], { name: string }>(
              "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'link_applications'",
            )
            .all(),
        ).toEqual([]);
        // 没有旧数据 → 不会有归档。
        expect(existsSync(legacyLinkAppArchivePath(dir))).toBe(false);
      } finally {
        handle.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps a malformed legacy row out of the config file without losing the good ones', () => {
    const dir = mkdtempSync(join(tmpdir(), 'todo-link-apps-bad-'));
    try {
      const legacy = new Database(join(dir, 'legacy.db'));
      legacy.exec(`
        CREATE TABLE schema_meta (version INTEGER PRIMARY KEY);
        INSERT INTO schema_meta(version) VALUES (33);
        CREATE TABLE link_applications (
          id TEXT PRIMARY KEY, config_json TEXT NOT NULL,
          pinned INTEGER NOT NULL DEFAULT 0, last_used_at INTEGER, created_at INTEGER NOT NULL
        );
        INSERT INTO link_applications VALUES ('good', '{"id":"good","name":"好应用","scheme":"goodapp","templates":[]}', 0, NULL, 1);
        INSERT INTO link_applications VALUES ('broken', 'not json', 0, NULL, 2);
      `);
      legacy.close();
      const migrated = openDb(join(dir, 'legacy.db'));
      migrated.close();

      const settingsDir = mkdtempSync(join(tmpdir(), 'todo-link-apps-bad-cfg-'));
      try {
        const settings = new SettingsStore(settingsDir);
        // 坏行被丢掉，好行留下 —— 不能因为一条脏数据把整批配置丢掉。
        expect(importLegacyLinkApps(settings, readLegacyLinkAppArchive(dir))).toBe(1);
        expect(settings.getLinkApplications().map((item) => item.id)).toEqual(['good']);
      } finally {
        rmSync(settingsDir, { recursive: true, force: true });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
