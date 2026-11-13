// AI 工作区（workspace）路径解析。
//
// 2.0 起工作区固定叫 `ai-workspace`（用户显式配置优先）。旧版本的
// `dsh_workspace` 改名 / 合并迁移随兼容层一起删掉了 —— 2.0 没有从 1.x
// 升级的通道，旧目录不会被读取、也不会被改名。

import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { AI_WORKSPACE_SUBDIR } from '../../shared/constants';

/**
 * 工作区路径：用户显式配置优先，否则落在 `<dataDir>/ai-workspace`。
 * 纯路径计算，不碰磁盘。
 */
export function resolveAIWorkspace(dataDir: string, configured?: string | null): string {
  if (configured?.trim()) return configured;
  return join(dataDir, AI_WORKSPACE_SUBDIR);
}

/** 解析并准备工作区目录（不存在就建出来），返回实际生效的路径。 */
export function ensureAIWorkspace(dataDir: string, configured?: string | null): string {
  const target = resolveAIWorkspace(dataDir, configured);
  if (!existsSync(target)) mkdirSync(target, { recursive: true });
  return target;
}
