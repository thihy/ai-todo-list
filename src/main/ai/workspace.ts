import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { AI_WORKSPACE_SUBDIR } from '../../shared/constants';

/** Adopt existing user files in place; a runtime migration must not move them. */
export function resolveAIWorkspace(dataDir: string, configured?: string | null): string {
  if (configured?.trim()) return configured;
  const legacy = join(dataDir, 'dsh_workspace');
  return existsSync(legacy) ? legacy : join(dataDir, AI_WORKSPACE_SUBDIR);
}
