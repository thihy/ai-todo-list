import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import {
  bundledSearchBinDir,
  prependBundledSearchPath,
} from '../../packages/desktop/app/main/ai/sdk-search';
import { createSdkTools } from '../../packages/desktop/app/main/ai/sdk-tools';

const originalPath = process.env.PATH;

afterEach(() => {
  if (originalPath === undefined) delete process.env.PATH;
  else process.env.PATH = originalPath;
});

describe('Pi SDK tools', () => {
  it('provides native filesystem and platform shell tools and reads a real file', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'sdk-tools-'));
    try {
      await writeFile(join(workspace, 'note.md'), 'sdk-native-file');
      const tools = createSdkTools(workspace);
      expect(tools.map(tool => tool.name)).toEqual(expect.arrayContaining([
        'read',
        'write',
        'edit',
        'find',
        'grep',
        'ls',
        process.platform === 'win32' ? 'powershell' : 'bash',
      ]));
      const read = tools.find(tool => tool.name === 'read')!;
      const result = await read.execute(
        'read-call',
        { path: 'note.md' },
        new AbortController().signal,
        undefined,
        {} as never,
      );
      expect(JSON.stringify(result.content)).toContain('sdk-native-file');
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  });

  it.runIf(process.platform === 'win32')('prepends the bundled search directory once', () => {
    const binDir = bundledSearchBinDir();
    expect(binDir).toBeDefined();
    process.env.PATH = ['C:\\Windows\\System32', binDir, 'C:\\Windows'].join(delimiter);

    prependBundledSearchPath();
    prependBundledSearchPath();

    const entries = process.env.PATH!.split(delimiter);
    expect(entries[0]).toBe(binDir);
    expect(entries.filter(entry => entry.toLowerCase() === binDir!.toLowerCase())).toHaveLength(1);
  });

  it.runIf(process.platform === 'win32')('uses Pi native find and grep with the bundled tools', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'sdk-search-'));
    try {
      await mkdir(join(workspace, 'src'));
      await mkdir(join(workspace, 'src', 'deep'));
      await mkdir(join(workspace, 'ignored'));
      await mkdir(join(workspace, 'node_modules'));
      await writeFile(
        join(workspace, '.gitignore'),
        'ignored/\nnode_modules/\n',
      );
      await writeFile(
        join(workspace, 'src', 'keep.ts'),
        'export const marker = "search-native-token";\n',
      );
      await writeFile(
        join(workspace, 'src', 'deep', 'keep.ts'),
        'export const marker = "search-native-token";\n',
      );
      await writeFile(
        join(workspace, 'ignored', 'skip.ts'),
        'export const marker = "search-native-token";\n',
      );
      await writeFile(
        join(workspace, 'node_modules', 'skip.ts'),
        'export const marker = "search-native-token";\n',
      );

      process.env.PATH = '';
      const tools = createSdkTools(workspace);
      expect(process.env.PATH).toBe(bundledSearchBinDir());

      const find = tools.find(tool => tool.name === 'find')!;
      const grep = tools.find(tool => tool.name === 'grep')!;
      const signal = new AbortController().signal;
      const found = await find.execute(
        'find-call',
        { pattern: '*.ts' },
        signal,
        undefined,
        {} as never,
      );
      expect(JSON.stringify(found.content)).toContain('src/keep.ts');
      expect(JSON.stringify(found.content)).toContain('src/deep/keep.ts');
      expect(JSON.stringify(found.content)).not.toContain('ignored/skip.ts');
      expect(JSON.stringify(found.content)).not.toContain('node_modules/skip.ts');

      const matched = await grep.execute(
        'grep-call',
        {
          pattern: 'search-native-token',
          path: 'src',
        },
        signal,
        undefined,
        {} as never,
      );
      expect(JSON.stringify(matched.content)).toContain('keep.ts:1:');
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  });
});
