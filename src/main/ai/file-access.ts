import { homedir } from 'node:os';
import { isAbsolute, join, parse, resolve } from 'node:path';

export interface FileAccessSettings {
  externalFileAccess?: 'deny' | 'ask';
  externalReadDirs?: string[];
  skillDirs?: string[];
  sandboxReadDirs?: string[];
  sandboxWriteDirs?: string[];
}

export const standardSkillRoot = (): string => join(homedir(), '.agents', 'skills');
export const globalSkillRoots = (): string[] => [standardSkillRoot(), join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'skills'), join(homedir(), '.claude', 'skills'), join(process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent'), 'skills')];

/** Validate before persisting: relative paths must never silently grant cwd. */
export function directoryList(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 100) throw new Error('目录列表最多允许 100 项');
  const dirs = value.map((item) => {
    if (typeof item !== 'string' || !item.trim() || item.includes('\0')) throw new Error('目录路径无效');
    const text = item.trim();
    const expanded = /^~[\\/]/.test(text) ? join(homedir(), text.slice(2)) : text;
    if (!isAbsolute(expanded)) throw new Error('请填写绝对目录路径，或使用 ~/ 开头的用户目录');
    return resolve(expanded);
  });
  return [...new Map(dirs.map((dir) => [process.platform === 'win32' ? dir.toLowerCase() : dir, dir])).values()];
}

export function validateFileAccessPatch(value: FileAccessSettings, { allowLegacySandboxReadRoots = false } = {}): FileAccessSettings {
  if (value.externalFileAccess !== undefined && value.externalFileAccess !== 'ask' && value.externalFileAccess !== 'deny') {
    throw new Error('外部文件访问方式无效');
  }
  const sandboxReadDirs = value.sandboxReadDirs === undefined ? undefined : directoryList(value.sandboxReadDirs);
  if (!allowLegacySandboxReadRoots) {
    for (const path of sandboxReadDirs ?? []) assertSandboxReadDirectory(path);
  }
  return {
    ...(value.externalFileAccess !== undefined ? { externalFileAccess: value.externalFileAccess } : {}),
    ...(value.externalReadDirs !== undefined ? { externalReadDirs: directoryList(value.externalReadDirs) } : {}),
    ...(sandboxReadDirs !== undefined ? { sandboxReadDirs } : {}),
    ...(value.sandboxWriteDirs !== undefined ? { sandboxWriteDirs: directoryList(value.sandboxWriteDirs) } : {}),
    ...(value.skillDirs !== undefined ? { skillDirs: directoryList(value.skillDirs) } : {}),
  };
}

export function assertSandboxReadDirectory(path: string): void {
  if (process.platform === 'win32' && /^[a-z]:\\$/i.test(path) && parse(path).root === path)
    throw new Error(`沙箱只读目录不能使用磁盘根目录 ${path}，请选择具体子目录。`);
}
