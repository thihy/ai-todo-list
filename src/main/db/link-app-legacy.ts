// v34 迁移：把 `link_applications` 表里的应用链接配置导出成归档 JSON，
// 然后删表。
//
// 为什么不直接写 config.json：写配置文件需要 SettingsStore 的上下文
// （路径在 userData，且要跟其它设置字段合并），而迁移期拿不到它。归档把
// 「读旧表」和「写新配置」两个阶段解耦：
//
//   1. 迁移期（这里）：导出 `{dataDir}/migration-backups/link-applications-v34.json`
//      并删表。
//   2. bootstrap 期（src/main/index.ts）：读归档 → 并进 config.json → 删归档。
//
// 崩溃安全：归档还在就说明第 2 步没跑完，下次启动再并一次（按 ID 去重，
// 幂等）。

import type Database from 'better-sqlite3';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** 旧表的一行。config_json 里存的是完整应用定义（含模板）。 */
export interface LegacyLinkAppRow {
  id: string;
  config_json: string;
  pinned: number;
  last_used_at: number | null;
}

const ARCHIVE_DIR = 'migration-backups';
const ARCHIVE_NAME = 'link-applications-v34.json';

/** 归档文件的绝对路径（数据目录下）。 */
export function legacyLinkAppArchivePath(rootDir: string): string {
  return join(rootDir, ARCHIVE_DIR, ARCHIVE_NAME);
}

/**
 * 导出旧表内容并删表。表不存在时什么都不做（新库、或已经迁过的库）。
 */
export function exportLegacyLinkApps(db: Database.Database): void {
  const exists = db
    .prepare<[], { name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'link_applications'",
    )
    .get();
  if (!exists) return;
  const rows = db
    .prepare<[], LegacyLinkAppRow>(
      'SELECT id, config_json, pinned, last_used_at FROM link_applications ORDER BY created_at, id',
    )
    .all();
  if (rows.length) {
    const root = dirname(db.name);
    const dir = join(root, ARCHIVE_DIR);
    mkdirSync(dir, { recursive: true });
    // 归档只是迁移途中的中转站，不是长期备份 —— 它会被 bootstrap 消费掉。
    writeFileSync(
      join(dir, ARCHIVE_NAME),
      JSON.stringify({ version: 1, applications: rows }, null, 2),
      'utf8',
    );
  }
  db.exec('DROP TABLE IF EXISTS link_applications;');
}

/**
 * 读回归档内容。没有归档（从未迁移过 / 已经迁完）时返回空数组。
 */
export function readLegacyLinkAppArchive(rootDir: string): LegacyLinkAppRow[] {
  const path = legacyLinkAppArchivePath(rootDir);
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as {
      applications?: LegacyLinkAppRow[];
    };
    return Array.isArray(parsed.applications) ? parsed.applications : [];
  } catch {
    return [];
  }
}
