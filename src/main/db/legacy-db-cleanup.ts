// 迁移收尾：把遗留库里剩下的「死表」退休掉，然后让整个库文件消失。
//
// 背景：v1.1.0 的目标是彻底去 SQLite —— 新装不建库，老装升级后连库文件
// 一起删掉。每一次迁移都会在导出数据后把自己的表 DROP 掉，所以迁移链跑完
// 之后，库里**理论上**只剩 schema_meta。
//
// 但「理论上」有个漏洞：v33 退休死表时漏了 `memo_attachments`（备忘录
// 功能的遗留表，全代码库零引用）。只要它还在，
// 「只剩 schema_meta」的判断就不成立，库文件永远删不掉 ——
// 每次启动都会重新打开遗留库，v1.1.0 承诺的「不再携带 SQLite」在
// 老装上就打了折扣。
//
// 这个模块把收尾做实：
//   - 忽略 schema_meta 与 SQLite 自带的内部表（sqlite_*）；
//   - 有行的表先导出到 `migration-backups/leftover-tables-v38.json`
//     再删 —— 宁可多留一份备份，也不静默丢数据；
//   - 空表直接删。
//
// 注意：这里用 `import type` 引 better-sqlite3，编译后不留下运行时依赖 ——
// 新装根本不加载这个模块，也就更不会加载 better-sqlite3。

import type Database from 'better-sqlite3';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const LEGACY_BACKUP_SUBDIR = 'migration-backups';

export interface LegacyTableCleanupResult {
  /** 被 DROP 掉的表名（schema_meta 与 sqlite_* 不算在内）。 */
  dropped: string[];
  /** 删之前导出过内容的表名 —— 它们的行留在了备份 JSON 里。 */
  exported: string[];
  /** 备份文件路径；没有可导出的表时为 null。 */
  backupPath: string | null;
}

function quoteIdentifier(name: string): string {
  return '"' + name.replace(/"/g, '""') + '"';
}

/**
 * 退休遗留库里的死表。调用方随后关闭连接并删除库文件。
 *
 * @param db 已跑完迁移链的遗留库连接
 * @param rootDir 数据目录（备份 JSON 写在它的 migration-backups/ 下）
 * @param backupFileName 备份文件名，默认 leftover-tables-v38.json
 */
export function retireLegacyTables(
  db: Database.Database,
  rootDir: string,
  backupFileName = 'leftover-tables-v38.json',
): LegacyTableCleanupResult {
  const tables = db
    .prepare<[], { name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' " +
        "AND name <> 'schema_meta' AND name NOT LIKE 'sqlite_%'",
    )
    .all();

  const dropped: string[] = [];
  const exported: string[] = [];
  const payload: Record<string, unknown[]> = {};

  // 迁移阶段 openDb() 会把 foreign_keys 关掉，但这段代码跑在 bootstrap
  // 阶段（外键已重新打开）。DROP 一张被别的表引用着的表会被外键挡住，
  // 所以这里临时关掉再恢复。
  db.pragma('foreign_keys = OFF');
  try {
    for (const { name } of tables) {
      const quoted = quoteIdentifier(name);
      const rows = db.prepare(`SELECT * FROM ${quoted}`).all() as unknown[];
      if (rows.length > 0) {
        payload[name] = rows;
        exported.push(name);
      }
      db.prepare(`DROP TABLE IF EXISTS ${quoted}`).run();
      dropped.push(name);
    }
  } finally {
    db.pragma('foreign_keys = ON');
  }

  let backupPath: string | null = null;
  if (exported.length > 0) {
    const dir = join(rootDir, LEGACY_BACKUP_SUBDIR);
    mkdirSync(dir, { recursive: true });
    backupPath = join(dir, backupFileName);
    writeFileSync(backupPath, JSON.stringify(payload, null, 2), 'utf8');
  }

  return { dropped, exported, backupPath };
}
