import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { drawingVersionDescription } from '@ai-todo/plugin-editor-drawing/main';

it('normalizes Excalidraw data URLs and supplies editor-owned AI guidance', () => {
  const embedded = 'data:image/png;base64,AAAA';
  const body = JSON.stringify({
    elements: [{
      id: 'rect',
      type: 'rectangle',
      text: '服务架构',
      customData: { image: embedded },
    }],
    appState: {},
  });
  const context = drawingVersionDescription({
    fileName: '架构图.excalidraw',
    base: null,
    current: body,
    firstVersion: true,
  });

  expect(context).toMatchObject({
    fileName: '架构图.excalidraw',
    format: 'Excalidraw',
    firstVersion: true,
    instructions: expect.stringContaining('实际元素'),
  });
  expect(context.current).toContain('服务架构');
  expect(context.current).toContain('内嵌数据 SHA-256');
  expect(context.current).not.toContain(embedded);
  expect(context.current).toContain(
    createHash('sha256').update(embedded).digest('hex'),
  );
});
