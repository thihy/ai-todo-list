import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { DocumentPluginStore } from '../../packages/desktop/app/main/document-plugin-store';

it('verifies offline payloads and independently removes and reinstalls an editor', async () => {
  const root = await mkdtemp(join(tmpdir(), 'document-plugins-'));
  const source = join(root, 'source');
  const installed = join(root, 'installed');
  const shared = 'assets/shared.js';
  const drawing = 'assets/drawing.js';
  const mindmap = 'assets/mindmap.js';
  const hashes = Object.fromEntries([drawing, mindmap, shared].map(file =>
    [file, createHash('sha256').update(file).digest('hex')],
  ));
  const inventory = {
    drawing: { version: '2.0.5', entry: drawing, files: [drawing, shared], sha256: hashes },
    mindmap: { version: '2.0.5', entry: mindmap, files: [mindmap, shared], sha256: hashes },
  };
  const store = new DocumentPluginStore(installed, inventory);
  try {
    await store.initialize();
    expect(store.asset(drawing)).toBeNull();
    expect(store.asset('index.html')).toBeUndefined();
    await mkdir(join(source, 'assets'), { recursive: true });
    await writeFile(join(source, drawing), 'tampered');
    await expect(store.install('drawing', source)).rejects.toThrow('与此版本不匹配');
    expect(store.available('drawing')).toBe(false);

    for (const file of [drawing, mindmap, shared]) await writeFile(join(source, file), file);
    await Promise.all([store.install('drawing', source), store.install('mindmap', source)]);
    const restarted = new DocumentPluginStore(installed, inventory);
    await restarted.initialize();
    expect(restarted.available('drawing')).toBe(true);
    expect(restarted.available('mindmap')).toBe(true);
    expect(restarted.snapshot()).toEqual({ drawing: true, mindmap: true });
    await restarted.remove('drawing');
    expect(restarted.asset(drawing)).toBeNull();
    await expect(readFile(join(installed, 'drawing', drawing))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(restarted.asset(shared)!, 'utf8')).toBe(shared);
    const afterRemoval = new DocumentPluginStore(installed, inventory);
    await afterRemoval.initialize(source);
    expect(afterRemoval.snapshot()).toEqual({ drawing: false, mindmap: true });
    await restarted.install('drawing', source);
    expect(await readFile(restarted.asset(drawing)!, 'utf8')).toBe(drawing);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
