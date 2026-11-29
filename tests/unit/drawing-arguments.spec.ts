import { expect, it } from 'vitest';
import { z } from 'zod';
import { drawingApplyFields } from '../../packages/contracts/src/drawing-engine-schema';
import { parseDrawingApplyArguments } from '@ai-todo/plugin-editor-drawing/main';

const request = (y: unknown) => ({ drawingId: 'file:real-drawing', opId: 'labels', baseRevision: 'real-revision', operations: [{ kind: 'add', element: { id: 'label', type: 'text', x: 120, y, text: '说明' } }] });
it.each(['262.92', '263', '-12.5', '1e2'])('normalizes the exact numeric-string failure %s without mutating the model transcript', y => {
  const raw = request(y);
  const parsed = parseDrawingApplyArguments(raw);
  expect(parsed.arguments.operations[0]).toMatchObject({ kind: 'add', element: { x: 120, y: Number(y) } });
  expect(parsed.converted).toEqual(['operations.0.element.y']);
  expect(raw.operations[0].element.y).toBe(y);
  expect(parsed.arguments).toMatchObject({ drawingId: raw.drawingId, baseRevision: raw.baseRevision, opId: raw.opId });
  expect(z.object(drawingApplyFields).safeParse(parsed.arguments).success).toBe(true);
});
it.each(['260+3', '263px', '', 'NaN', 'Infinity', '1e9999', '1000001'])('rejects %s with the precise operation path and no unrelated union branches', y => {
  expect(() => parseDrawingApplyArguments(request(y))).toThrow('operations.0.element.y');
  expect(() => parseDrawingApplyArguments(request(y))).not.toThrow('from, to');
});
it('normalizes update changes but never coerces identifiers or drops unsupported fields', () => {
  const parsed = parseDrawingApplyArguments({ ...request(100), operations: [{ kind: 'update', id: '123', changes: { x: '120', fontSize: '16' } }] });
  expect(parsed.arguments.operations[0]).toEqual({ kind: 'update', id: '123', changes: { x: 120, fontSize: 16 } });
  expect(() => parseDrawingApplyArguments({ ...request(100), operations: [{ kind: 'update', id: '123', changes: { version: 5 } }] })).toThrow('version');
});
