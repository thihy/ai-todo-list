import { expect, it } from 'vitest';
import { layoutDrawingGraph } from '@ai-todo/plugin-editor-drawing/main';
import { complexProjectGraph } from '../fixtures/complex-project-graph';

it('routes a connected branching graph with merges and feedback around every node', async () => {
  const result = await layoutDrawingGraph(complexProjectGraph);
  const nodes = result.filter(e => e.type !== 'arrow' && e.text === undefined);
  const arrows = result.filter(e => e.type === 'arrow');
  expect(nodes).toHaveLength(25);
  expect(arrows).toHaveLength(complexProjectGraph.edges.length);
  expect(new Set(nodes.map(n => Math.round(n.y))).size).toBeGreaterThan(4);
  for (let i = 0; i < nodes.length; i++) for (const b of nodes.slice(i + 1)) {
    const a = nodes[i]!;
    expect(a.x < b.x+b.width && a.x+a.width > b.x && a.y < b.y+b.height && a.y+a.height > b.y).toBe(false);
  }
  for (const arrow of arrows) {
    const points = arrow.points!.map(([x,y]) => ({ x: arrow.x+x!, y: arrow.y+y! }));
    for (let i = 1; i < points.length; i++) {
      const a = points[i-1]!, b = points[i]!;
      expect(a.x === b.x || a.y === b.y).toBe(true);
      for (const node of nodes.filter(n => n.id !== arrow.start?.id && n.id !== arrow.end?.id)) {
        const intersects = a.x === b.x
          ? a.x > node.x+1 && a.x < node.x+node.width-1 && Math.max(a.y,b.y) > node.y+1 && Math.min(a.y,b.y) < node.y+node.height-1
          : a.y > node.y+1 && a.y < node.y+node.height-1 && Math.max(a.x,b.x) > node.x+1 && Math.min(a.x,b.x) < node.x+node.width-1;
        expect(intersects, `${arrow.id} crosses ${node.id}`).toBe(false);
      }
    }
  }
  for (const label of result.filter(e => e.text)) for (const node of nodes) {
    expect(label.x < node.x+node.width && label.x+label.width > node.x && label.y < node.y+node.height && label.y+label.height > node.y, `${label.id} overlaps ${node.id}`).toBe(false);
  }
});
