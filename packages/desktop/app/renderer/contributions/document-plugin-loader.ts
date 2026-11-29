import type { RendererDocumentPluginStatus } from '@ai-todo/contracts';
import type { DocumentEditorPayload } from '@ai-todo/documents/renderer';

type PayloadModule = {
  readonly documentPlugin?: DocumentEditorPayload;
  readonly default?: DocumentEditorPayload;
};

const moduleCache = new Map<string, Promise<DocumentEditorPayload>>();

async function loadStyles(
  payloadId: string,
  status: RendererDocumentPluginStatus,
  generation: number,
): Promise<void> {
  for (const existing of document.querySelectorAll<HTMLLinkElement>(
    `link[data-document-plugin="${payloadId}"]`,
  )) {
    existing.remove();
  }
  const styles = status.styles?.[payloadId] ?? [];
  await Promise.all(styles.map(style => new Promise<void>((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.dataset.documentPlugin = payloadId;
    const url = new URL(style, document.baseURI);
    url.searchParams.set('generation', String(generation));
    link.href = url.href;
    link.addEventListener('load', () => resolve(), { once: true });
    link.addEventListener(
      'error',
      () => reject(new Error(`文档插件 ${payloadId} 的样式加载失败：${style}`)),
      { once: true },
    );
    document.head.append(link);
  })));
}

async function importDevelopmentPayload(
  payloadId: string,
): Promise<PayloadModule> {
  if (!import.meta.env.DEV) {
    throw new Error('未安装文档插件载荷，且当前构建不包含开发版回退。');
  }
  const { importDevelopmentDocumentPluginPayload } = await import(
    './document-plugin-loader.dev'
  );
  return importDevelopmentDocumentPluginPayload(payloadId);
}

async function loadUncached(
  payloadId: string,
  status: RendererDocumentPluginStatus,
  generation: number,
): Promise<DocumentEditorPayload> {
  let imported: PayloadModule;
  if (status.managed) {
    const entry = status.entries[payloadId];
    if (!entry) {
      throw new Error(`文档插件 ${payloadId} 尚未安装`);
    }
    await loadStyles(payloadId, status, generation);
    const url = new URL(entry, document.baseURI).href;
    const versioned = new URL(url);
    versioned.searchParams.set('generation', String(generation));
    imported = await import(/* @vite-ignore */ versioned.href) as PayloadModule;
  } else {
    imported = await importDevelopmentPayload(payloadId);
  }

  const payload = imported.documentPlugin ?? imported.default;
  if (
    !payload ||
    (typeof payload.Editor !== 'object' && typeof payload.Editor !== 'function')
  ) {
    throw new Error(`文档插件 ${payloadId} 没有有效编辑器入口`);
  }
  return payload;
}

export function loadDocumentPluginPayload(
  payloadId: string,
  status: RendererDocumentPluginStatus,
  generation: number,
): Promise<DocumentEditorPayload> {
  const key = `${payloadId}:${status.managed ? 'managed' : 'development'}:${generation}`;
  let pending = moduleCache.get(key);
  if (!pending) {
    pending = loadUncached(payloadId, status, generation);
    moduleCache.set(key, pending);
    pending.catch(() => moduleCache.delete(key));
  }
  return pending;
}

export function clearDocumentPluginPayloadCache(payloadId?: string): void {
  if (!payloadId) {
    moduleCache.clear();
    return;
  }
  for (const key of moduleCache.keys()) {
    if (key.startsWith(`${payloadId}:`)) moduleCache.delete(key);
  }
}

export function removeDocumentPluginStyles(payloadId: string): void {
  for (const existing of document.querySelectorAll<HTMLLinkElement>(
    `link[data-document-plugin="${payloadId}"]`,
  )) {
    existing.remove();
  }
}
