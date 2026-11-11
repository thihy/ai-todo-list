// v35 迁移：把 `tag_catalog` 表里的标签目录导出成归档 JSON，然后删表。
//
// 为什么不在迁移里直接写 config.json：写配置文件需要 SettingsStore 的上下文
// （路径在 userData），迁移期拿不到它。归档把「读旧表」和「写新配置」解耦：
//
//   1. 迁移期（这里）：导出 `{dataDir}/migration-backups/tag-catalog-v35.json`
//      并删表。
//   2. bootstrap 期（src/main/index.ts）：读归档 → 并进 config.json → 删归档。
//
// 崩溃安全：归档还在就说明第 2 步没跑完，下次启动再并一次（按名称去重，幂等）。
//
// 注意：`tags` 关联表（任务 ↔ 标签）**不**在这里搬 —— 那是任务数据，
// 跟着任务本体一起搬到 todo.json。

import type Database from 'better-sqlite3';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** 旧表的一行。retired_at 为 null 表示活跃。 */
export interface LegacyTagCatalogRow {
  name: string;
  color: string;
  retired_at: number | null;
}

const ARCHIVE_DIR = 'migration-backups';
const ARCHIVE_NAME = 'tag-catalog-v35.json';

/** 归档文件的绝对路径（数据目录下）。 */
export function legacyTagCatalogArchivePath(rootDir: string): string {
  return join(rootDir, ARCHIVE_DIR, ARCHIVE_NAME);
}

/**
 * 导出旧表内容并删表。表不存在时什么都不做（新库、或已经迁过的库）。
 */
export function exportLegacyTagCatalog(db: Database.Database): void {
  const exists = db
    .prepare<[], { name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tag_catalog'",
    )
    .get();
  if (!exists) return;
  const rows = db
    .prepare<[], LegacyTagCatalogRow>(
      'SELECT name, color, retired_at FROM tag_catalog ORDER BY name',
    )
    .all();
  if (rows.length) {
    const root = dirname(db.name);
    const dir = join(root, ARCHIVE_DIR);
    mkdirSync(dir, { recursive: true });
    // 归档只是迁移途中的中转站，不是长期备份 —— 它会被 bootstrap 消费掉。
    writeFileSync(
      join(dir, ARCHIVE_NAME),
      JSON.stringify({ version: 1, tags: rows }, null, 2),
      'utf8',
    );
  }
  db.exec('DROP TABLE IF EXISTS tag_catalog;');
}

/**
 * 读回归档内容。没有归档（从未迁移过 / 已经迁完）时返回空数组。
 */
export function readLegacyTagCatalogArchive(rootDir: string): LegacyTagCatalogRow[] {
  const path = legacyTagCatalogArchivePath(rootDir);
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as {
      tags?: LegacyTagCatalogRow[];
    };
    return Array.isArray(parsed.tags) ? parsed.tags : [];
  } catch {
    return [];
  }
}
