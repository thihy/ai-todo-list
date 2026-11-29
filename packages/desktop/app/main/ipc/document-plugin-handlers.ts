import { BrowserWindow, dialog } from 'electron';
import { join } from 'node:path';
import { showOpenDialog } from '@ai-todo/platform';
import type { DocumentPluginStore } from '../document-plugin-store';
import { failResult, okResult, register } from './router';

export function registerDocumentPluginHandlers(
  plugins: DocumentPluginStore,
  defaultSource?: string,
): void {
  register('app.documentPlugins', async (event, request) => {
    const state = () => {
      const editors = plugins.snapshot();
      return okResult({
        managed: true,
        editors,
        catalog: plugins.catalog(),
        entries: Object.fromEntries(
          Object.keys(editors).map(id => [
            id,
            plugins.entry(id),
          ]),
        ),
        styles: Object.fromEntries(
          Object.keys(editors).map(id => [
            id,
            plugins.styles(id),
          ]),
        ),
        drawing: plugins.available('drawing'),
        mindmap: plugins.available('mindmap'),
      });
    };
    if (request?.action === 'status') return state();
    const id = request?.id;
    if (typeof id !== 'string' || !plugins.has(id)) {
      return failResult('invalid_plugin', '未知的文档插件');
    }
    try {
      if (request.action === 'install') {
        if (defaultSource) {
          await plugins.install(id, join(defaultSource, id));
          return state();
        }
        const owner = BrowserWindow.fromWebContents(event.sender);
        if (!owner) return failResult('missing_window', '找不到当前窗口');
        const selected = await showOpenDialog(dialog, owner, {
          title: '选择文档插件离线包',
          properties: ['openFile'],
          filters: [{ name: '文档插件离线包', extensions: ['zip'] }],
        });
        const archive = selected.filePaths[0];
        if (!selected.canceled && archive) await plugins.install(id, archive);
      } else if (request.action === 'remove') {
        await plugins.remove(id);
      } else {
        return failResult('invalid_action', '未知的文档插件操作');
      }
    } catch (cause) {
      return failResult(
        request.action === 'install'
          ? 'document_plugin_install_failed'
          : 'document_plugin_remove_failed',
        cause instanceof Error ? cause.message : String(cause),
      );
    }
    return state();
  });
}
