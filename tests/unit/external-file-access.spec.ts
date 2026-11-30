// @vitest-environment node
import { afterAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { handlePreExecute } from '../../packages/desktop/app/main/ai/runtime';
import { directoryList, validateFileAccessPatch } from '../../packages/desktop/app/main/ai/file-access';
import { isWithinWorkspace } from '../../packages/desktop/app/main/ai/path-guard';

const root = mkdtempSync(join(tmpdir(), 'file-access-'));
const workspace = join(root, 'workspace');
const allowed = join(root, 'allowed');
const outside = join(root, 'outside');
for (const dir of [workspace, allowed, outside]) mkdirSync(dir);
afterAll(() => rmSync(root, { recursive: true, force: true }));

async function gate(preset: string, path: string, name = 'read', options = {}) {
  const next = vi.fn().mockResolvedValue({ kind: 'allow' });
  const result = await handlePreExecute({ name, arguments: { file_path: path, path, command: 'Get-Content outside.txt' } } as never, next,
    { settings: { get: () => ({ aiWorkspaceDir: workspace, ...options }) }, currentPreset: () => preset });
  return { result, next };
}

describe('file read access', () => {
  it.each(['auto', 'read-only', 'workspace-write', 'danger-full-access'])(
    'allows an outside-workspace read under %s',
    async preset => {
      const { result, next } = await gate(preset, join(outside, 'secret.txt'));
      expect(result).toEqual({ kind: 'allow' });
      expect(next).toHaveBeenCalledOnce();
    },
  );

  it.each(['read', 'read_image', 'grep', 'glob', 'ls', 'find'])(
    'does not gate %s by workspace containment',
    async name => {
      const { result, next } = await gate('read-only', outside, name);
      expect(result).toEqual({ kind: 'allow' });
      expect(next).toHaveBeenCalledOnce();
    },
  );

  it('keeps write approvals and has no read whitelist side effects', async () => {
    expect((await gate('workspace-write', allowed, 'write', { skillDirs: [allowed] })).result.kind).toBe('ask');
    expect((await gate('workspace-write', outside, 'write')).result.kind).toBe('ask');
  });

  it('does not let a whitelist change path containment semantics', () => {
    writeFileSync(join(outside, 'present.md'), 'secret');
    const link = join(allowed, 'escape');
    try {
      symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    } catch {
      return;
    }
    expect(isWithinWorkspace(allowed, join(link, 'present.md'))).toBe(false);
    expect(isWithinWorkspace(allowed, join(link, 'missing', 'file.md'))).toBe(false);
  });
});

describe('directory settings validation', () => {
  it('expands standard home paths and deduplicates', () => {
    expect(directoryList([' ~/.agents/skills ', '~/.agents/skills'])).toEqual([join(homedir(), '.agents', 'skills')]);
  });

  it('rejects relative paths, nonstrings and NUL', () => {
    for (const value of [['relative'], [42], ['C:\\bad\0path'], 'root']) expect(() => directoryList(value)).toThrow();
    expect(() => validateFileAccessPatch({ skillDirs: ['relative'] })).toThrow();
    expect(() => validateFileAccessPatch({ sandboxWriteDirs: ['relative'] })).toThrow();
  });
});
