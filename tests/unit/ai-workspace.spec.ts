import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ensureAIWorkspace, resolveAIWorkspace } from '../../packages/desktop/app/main/ai/workspace';

describe('AI 工作区路径解析', () => {
  it('默认落在数据目录下的 ai-workspace', () => {
    expect(resolveAIWorkspace('/data')).toBe(join('/data', 'ai-workspace'));
  });

  it('用户显式配置优先', () => {
    expect(resolveAIWorkspace('/data', '/custom')).toBe('/custom');
    expect(resolveAIWorkspace('/data', '   ')).toBe(join('/data', 'ai-workspace'));
  });

  it('ensureAIWorkspace 会把目录建出来', () => {
    const dir = mkdtempSync(join(tmpdir(), 'todo-list-ws-'));
    try {
      const target = ensureAIWorkspace(dir);
      expect(target).toBe(join(dir, 'ai-workspace'));
      expect(existsSync(target)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
