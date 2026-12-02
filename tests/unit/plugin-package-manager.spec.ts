import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { PluginPackageManager } from '../../packages/plugin-management/src';

it('verifies offline payloads and independently removes and reinstalls an editor', async () => {
  const root = await mkdtemp(join(tmpdir(), 'plugin-packages-'));
  const source = join(root, 'source');
  const installed = join(root, 'installed');
  const shared = 'assets/shared.js';
  const drawing = 'assets/drawing.js';
  const mindmap = 'assets/mindmap.js';
  const drawingSkill = 'skills/drawing/SKILL.md';
  const hashes = Object.fromEntries(
    [drawing, mindmap, shared, drawingSkill].map((file) => [
      file,
      createHash('sha256').update(file).digest('hex'),
    ]),
  );
  const inventory = {
    drawing: {
      version: '2.0.5',
      entry: drawing,
      files: [drawing, shared, drawingSkill],
      sha256: hashes,
      capabilities: {
        fileType: {
          kind: 'drawing',
          label: '绘图',
          fileExtensions: ['.excalidraw'],
        },
      },
    },
    mindmap: { version: '2.0.5', entry: mindmap, files: [mindmap, shared], sha256: hashes },
  };
  const manager = new PluginPackageManager(installed, inventory);
  try {
    await manager.initialize();
    expect(manager.asset(drawing)).toBeNull();
    expect(manager.asset('index.html')).toBeUndefined();
    expect(manager.status()).toMatchObject({
      managed: true,
      packages: {
        drawing: {
          installed: false,
          entry: null,
          capabilities: {
            fileType: { kind: 'drawing' },
          },
        },
      },
    });
    await mkdir(join(source, 'assets'), { recursive: true });
    await writeFile(join(source, drawing), 'tampered');
    await expect(manager.install('drawing', source)).rejects.toThrow('与此版本不匹配');
    expect(manager.available('drawing')).toBe(false);

    await mkdir(join(source, 'skills', 'drawing'), { recursive: true });
    for (const file of [drawing, mindmap, shared, drawingSkill])
      await writeFile(join(source, file), file);
    await Promise.all([manager.install('drawing', source), manager.install('mindmap', source)]);
    const restarted = new PluginPackageManager(installed, inventory);
    await restarted.initialize();
    expect(restarted.available('drawing')).toBe(true);
    expect(restarted.available('mindmap')).toBe(true);
    expect(restarted.snapshot()).toEqual({ drawing: true, mindmap: true });
    expect(restarted.packageFile('drawing', drawingSkill)).toBe(
      join(installed, 'drawing', drawingSkill),
    );
    expect(restarted.packageFile('drawing', 'skills/missing/SKILL.md')).toBeNull();
    expect(restarted.packageFile('unknown', drawingSkill)).toBeUndefined();
    expect(restarted.status().packages['drawing']).toMatchObject({
      installed: true,
      entry: drawing,
      styles: [],
    });
    await restarted.remove('drawing');
    expect(restarted.asset(drawing)).toBeNull();
    expect(restarted.packageFile('drawing', drawingSkill)).toBeNull();
    await expect(readFile(join(installed, 'drawing', drawing))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(await readFile(restarted.asset(shared)!, 'utf8')).toBe(shared);
    const afterRemoval = new PluginPackageManager(installed, inventory);
    await afterRemoval.initialize(source);
    expect(afterRemoval.snapshot()).toEqual({ drawing: false, mindmap: true });
    await restarted.install('drawing', source);
    expect(await readFile(restarted.asset(drawing)!, 'utf8')).toBe(drawing);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
