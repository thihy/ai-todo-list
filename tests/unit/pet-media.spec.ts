import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import cat from '../../src/shared/companion-motion-graph';
import dog from '../../src/shared/puppy-motion-graph';
import { validateMotionGraph } from '../../src/shared/pet-motion-graph';
import provenance from '../../src/renderer/assets/pet-provenance.json';
describe('imported desktop pet media', () => {
  it('has valid closed motion graphs and matching keyframe and clip hashes', () => {
    for (const [name, graph] of [['companion-graph', cat], ['puppy-graph', dog]] as const) {
      expect(validateMotionGraph(graph)).toEqual([]);
      const hash = (path: string) => createHash('sha256').update(readFileSync(resolve('src/renderer/assets', name, path))).digest('hex');
      for (const node of graph.nodes) expect(hash(node.keyframe)).toBe(node.keyframeSha256);
      for (const edge of graph.edges) expect(hash(name === 'companion-graph' ? `${edge.id}.webm` : edge.video)).toBe(edge.videoSha256);
    }
    expect(cat.edges).toHaveLength(33); expect(dog.edges).toHaveLength(9);
    expect(dog.states.some(s => s.action as string === 'walk')).toBe(false);
  });
  it('matches the imported media provenance manifest', () => {
    for (const file of provenance.files) expect(createHash('sha256').update(readFileSync(resolve(file.path))).digest('hex')).toBe(file.sha256);
  });
});
