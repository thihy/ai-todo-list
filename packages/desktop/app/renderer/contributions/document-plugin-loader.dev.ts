import type { DocumentEditorPayload } from '@ai-todo/documents/renderer';

type PayloadModule = {
  readonly documentPlugin?: DocumentEditorPayload;
  readonly default?: DocumentEditorPayload;
};

/**
 * Development-only import map. Keeping the workspace imports here lets Vite
 * remove the optional editor engines from the production host graph.
 */
export async function importDevelopmentDocumentPluginPayload(
  payloadId: string,
): Promise<PayloadModule> {
  if (payloadId === 'drawing') {
    return import('@ai-todo/plugin-editor-drawing/payload');
  }
  if (payloadId === 'mindmap') {
    return import('@ai-todo/plugin-editor-mindmap/payload');
  }
  if (payloadId === 'office') {
    const { documentPlugin } = await import('@ai-todo/plugin-editor-office/payload');
    return { documentPlugin };
  }
  throw new Error(`没有可用的开发版编辑器载荷：${payloadId}`);
}
