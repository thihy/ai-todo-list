import type { DocumentFileType } from '@ai-todo/contracts';

export const drawingDocumentFileType = {
  kind: 'drawing',
  label: '绘图',
  fileExtensions: ['.excalidraw'],
  order: 20,
  referenceKind: 'drawing',
} satisfies DocumentFileType;
