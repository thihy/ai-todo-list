import { describe, it, expect } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSdkTools } from '../../packages/desktop/app/main/ai/sdk-tools';

describe('Pi SDK tools', () => {
  it('provides native filesystem and platform shell tools and reads a real file', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'sdk-tools-'));
    try {
      await writeFile(join(workspace, 'note.md'), 'sdk-native-file');
      const tools = createSdkTools(workspace);
      expect(tools.map(tool => tool.name)).toEqual(expect.arrayContaining(['read', 'write', 'edit', 'find', 'grep', 'ls', process.platform === 'win32' ? 'powershell' : 'bash']));
      const read = tools.find(tool => tool.name === 'read')!;
      const result = await read.execute('read-call', { path: 'note.md' }, new AbortController().signal, undefined, {} as never);
      expect(JSON.stringify(result.content)).toContain('sdk-native-file');
    } finally { await rm(workspace, { recursive: true, force: true }); }
  });
});
