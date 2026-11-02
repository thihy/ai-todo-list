import { expect, it } from 'vitest';
import { DrawingCanvasHost } from '../../src/main/drawing/canvas-host';
import { drawingContextData, createDrawingAgentContext } from '../../src/main/drawing/agent-context';
import type { LiveDrawingContext } from '../../src/shared/drawing-engine';

const scene = (revision: string, text: string): LiveDrawingContext => ({ drawingId: 'drawing', revision,
  elements: [{ id: 'a', type: 'text', text, strokeColor: '#ff0000' }], selectedElementIds: ['a'],
  viewport: { scrollX: 0, scrollY: 0, zoom: 1, width: 800, height: 600 } });

it('refreshes actual engine state for each Pi request, isolates conversations and preserves literal templates and disposal', async () => {
  let live = scene('one', 'before'); let requests = 0;
  const host = new DrawingCanvasHost({ send: () => {}, navigate: () => {},
    sendContext: (request, ownerId) => { requests++; host.contextResult({ ...request, ok: true, context: structuredClone(live) }, ownerId); } });
  host.canvasReady({ drawingId: 'drawing' }, 10);
  const sync = createDrawingAgentContext(host, () => 'todo');
  const other = createDrawingAgentContext(host, () => 'todo');
  sync.bind(host.activeTarget());
  try {
    const read = () => sync.read();
    expect(await read()).toContain('before');
    live = scene('two', '{{unknown_variable}}'); live.elements[0] = { ...(live.elements[0] as object), strokeColor: '#00ff00' };
    const updated = await read();
    expect(updated).toContain('{{unknown_variable}}'); expect(updated).toContain('#00ff00');
    expect(updated).toContain('"changed":["a"]'); expect(updated).toContain('"sinceRevision":"one"');
    const before = requests;
    expect(await other.read()).toBe(''); expect(requests).toBe(before);
    host.canvasGone('drawing', 10); host.canvasReady({ drawingId: 'drawing' }, 10);
    expect(await read()).toContain('"revision":"two"'); expect(requests).toBe(before + 1);
    sync.bind(undefined); expect(await read()).toBe('');
    sync.bind(host.activeTarget()); sync.dispose(); expect(await read()).toBe('');
  } finally { sync.dispose(); other.dispose(); }
});

it('reports text/style/deletion/selection changes and bounds large scene summaries', () => {
  const before = scene('one', 'old'); before.elements.push({ id: 'removed' });
  const after = scene('two', 'new'); after.selectedElementIds = [];
  after.elements.push(...Array.from({ length: 300 }, (_, i) => ({ id: `added-${i}`, type: 'text', text: 'x'.repeat(5000) })));
  const data = drawingContextData(after, before), parsed = JSON.parse(data);
  expect(data.length).toBeLessThan(33000); expect(parsed.truncated).toBe(true);
  expect(parsed.elements[0].text).toBe('new'); expect(parsed.changes.changed).toEqual(['a']);
  expect(parsed.changes.removed).toEqual(['removed']); expect(parsed.changes.selectionChanged).toBe(true);
});
