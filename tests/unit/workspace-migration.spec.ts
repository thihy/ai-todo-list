// AI 工作区改名迁移：dsh_workspace → ai-workspace。
//
// 契约：
//   - 旧目录在、新目录不在 → 直接改名（用户文件原样带走）
//   - 两个都在 → 把旧目录里新目录没有的条目复制过去（同名不覆盖），旧目录保留
//   - 用户显式配置了工作区 → 不动任何目录

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureAIWorkspace, resolveAIWorkspace } from '../../src/main/ai/workspace';

describe('AI 工作区迁移', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'todo-list-workspace-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('resolves to ai-workspace by default', () => {
    expect(resolveAIWorkspace(dir)).toBe(join(dir, 'ai-workspace'));
    expect(resolveAIWorkspace(dir, 'custom-workspace')).toBe('custom-workspace');
  });

  it('renames the legacy directory when the new one does not exist', () => {
    const legacy = join(dir, 'dsh_workspace');
    mkdirSync(legacy, { recursive: true });
    writeFileSync(join(legacy, 'note.md'), '用户的笔记');
    const result = ensureAIWorkspace(dir);
    expect(result.migration).toBe('renamed');
    expect(result.path).toBe(join(dir, 'ai-workspace'));
    expect(existsSync(legacy)).toBe(false);
    expect(readFileSync(join(dir, 'ai-workspace', 'note.md'), 'utf8')).toBe('用户的笔记');
  });

  it('merges the legacy directory into an existing one without overwriting', () => {
    const legacy = join(dir, 'dsh_workspace');
    const target = join(dir, 'ai-workspace');
    mkdirSync(legacy, { recursive: true });
    mkdirSync(target, { recursive: true });
    writeFileSync(join(legacy, 'old.txt'), '旧文件');
    writeFileSync(join(legacy, 'same.txt'), '旧版本');
    writeFileSync(join(target, 'same.txt'), '新版本');
    const result = ensureAIWorkspace(dir);
    expect(result.migration).toBe('merged');
    expect(result.legacyKept).toBe(true);
    expect(readFileSync(join(target, 'old.txt'), 'utf8')).toBe('旧文件');
    expect(readFileSync(join(target, 'same.txt'), 'utf8')).toBe('新版本');
    expect(existsSync(legacy)).toBe(true);
  });

  it('leaves everything alone when a workspace is configured explicitly', () => {
    const legacy = join(dir, 'dsh_workspace');
    mkdirSync(legacy, { recursive: true });
    const configured = join(dir, 'custom-workspace');
    const result = ensureAIWorkspace(dir, configured);
    expect(result.migration).toBe('none');
    expect(result.path).toBe(configured);
    expect(existsSync(legacy)).toBe(true);
    expect(existsSync(configured)).toBe(true);
  });
});
