import type { DocumentFileType } from '@ai-todo/contracts';

export const mindMapDocumentFileType = {
  kind: 'mindmap',
  label: '思维导图',
  fileExtensions: ['.mindmap'],
  order: 30,
  referenceKind: 'file',
  atomicWrite: true,
  supportsVersionDescription: false,
  initialContent(label: string): string {
    return JSON.stringify({ data: { text: label }, children: [] });
  },
  validateContent(content: string): void {
    const root = JSON.parse(content);
    if (typeof root?.data?.text !== 'string' || !Array.isArray(root.children)) {
      throw new Error('思维导图文件缺少有效的中心主题');
    }
  },
} satisfies DocumentFileType;
