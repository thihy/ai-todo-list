// AI 工作区（workspace）路径解析与一次性目录迁移。
//
// 1.1.0 起工作区正式叫 `ai-workspace`。旧版本用的是 `dsh_workspace`，
// 升级时把旧目录改名过来 —— 目录名本身就是产品的一部分（用户会在设置里
// 看到它、AI 工具的文件路径也指向它），继续沿用旧名没有意义。

import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { AI_WORKSPACE_SUBDIR } from '../../shared/constants';

/** 旧版本的工作区目录名（DSH 时代）。 */
export const LEGACY_AI_WORKSPACE_DIR = 'dsh_workspace';

/**
 * 工作区路径：用户显式配置优先，否则落在 `<dataDir>/ai-workspace`。
 * 纯路径计算，不碰磁盘。
 */
export function resolveAIWorkspace(dataDir: string, configured?: string | null): string {
  if (configured?.trim()) return configured;
  return join(dataDir, AI_WORKSPACE_SUBDIR);
}

export interface WorkspaceResolution {
  /** 实际生效的工作区路径。 */
  path: string;
  /** 迁移结果：改名 / 合并 / 无需迁移 / 失败回退。 */
  migration: 'renamed' | 'merged' | 'none' | 'failed';
  /** 旧目录是否仍留在原地（合并与失败两种情况会留下）。 */
  legacyKept: boolean;
  /** 从旧目录搬进新目录的条目数。 */
  moved: number;
}

/**
 * 解析并准备工作区：把旧的 `dsh_workspace` 迁到 `ai-workspace`。
 *
 * - 旧目录在、新目录不在 → 直接改名（目录里的用户文件原样带走）。
 * - 两个都在 → 把旧目录里新目录没有的条目**复制**过去（同名不覆盖），
 *   旧目录保留不删 —— 用户的文件不能因为一次改名被弄丢。
 * - 改名失败 → 回退到旧目录继续用，不挡启动。
 */
export function ensureAIWorkspace(dataDir: string, configured?: string | null): WorkspaceResolution {
  const target = resolveAIWorkspace(dataDir, configured);
  if (configured?.trim()) {
    mkdirSync(target, { recursive: true });
    return { path: target, migration: 'none', legacyKept: false, moved: 0 };
  }
  const legacy = join(dataDir, LEGACY_AI_WORKSPACE_DIR);
  if (!existsSync(legacy)) {
    mkdirSync(target, { recursive: true });
    return { path: target, migration: 'none', legacyKept: false, moved: 0 };
  }
  if (!existsSync(target)) {
    try {
      renameSync(legacy, target);
      return { path: target, migration: 'renamed', legacyKept: false, moved: 0 };
    } catch {
      // 改名失败（占用 / 权限）→ 继续用旧目录，别让用户的工作区凭空消失。
      return { path: legacy, migration: 'failed', legacyKept: true, moved: 0 };
    }
  }
  const moved = mergeLegacyWorkspace(legacy, target);
  return { path: target, migration: 'merged', legacyKept: true, moved };
}

/** 把旧工作区里新工作区没有的条目复制过去。同名条目保留新目录里的版本。 */
function mergeLegacyWorkspace(legacy: string, target: string): number {
  let moved = 0;
  let entries: string[] = [];
  try {
    entries = readdirSync(legacy);
  } catch {
    return 0;
  }
  for (const name of entries) {
    const from = join(legacy, name);
    const to = join(target, name);
    if (existsSync(to)) continue;
    try {
      if (statSync(from).isDirectory()) {
        mkdirSync(to, { recursive: true });
        for (const child of readdirSync(from)) {
          const childFrom = join(from, child);
          const childTo = join(to, child);
          if (existsSync(childTo)) continue;
          copyFileSync(childFrom, childTo);
          moved++;
        }
      } else {
        copyFileSync(from, to);
        moved++;
      }
    } catch {
      // 单个条目搬不动不影响其余条目。
    }
  }
  return moved;
}
