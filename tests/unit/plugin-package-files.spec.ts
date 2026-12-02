import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { collectPluginPackageDirectories } from '../../scripts/plugin-package-files.mjs';

it('always stages a plugin package skills directory', async () => {
  const root = mkdtempSync(join(tmpdir(), 'plugin-package-'));
  try {
    mkdirSync(join(root, 'resources'), { recursive: true });
    mkdirSync(join(root, 'skills', 'drawing-mcp'), { recursive: true });
    writeFileSync(join(root, 'skills', 'drawing-mcp', 'SKILL.md'), '# skill');

    await expect(collectPluginPackageDirectories(root, ['resources'])).resolves.toEqual([
      'resources',
      'skills',
    ]);
    await expect(collectPluginPackageDirectories(root, ['resources'], [])).resolves.toEqual(
      ['resources'],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
