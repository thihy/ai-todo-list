import { BrowserWindow, dialog } from 'electron';
import { join } from 'node:path';
import { showOpenDialog } from '@ai-todo/platform';
import type { PluginPackageManager } from '@ai-todo/plugin-management';
import { failResult, okResult, register } from './router';

export function registerPluginPackageHandlers(
  packages: PluginPackageManager,
  defaultSource?: string,
): void {
  register('app.pluginPackages', async (event, request) => {
    if (request?.action === 'status') return okResult(packages.status());
    const id = request?.id;
    if (typeof id !== 'string' || !packages.has(id)) {
      return failResult('invalid_plugin_package', '未知的插件包');
    }
    try {
      if (request.action === 'install') {
        if (defaultSource) {
          await packages.install(id, join(defaultSource, id));
          return okResult(packages.status());
        }
        const owner = BrowserWindow.fromWebContents(event.sender);
        if (!owner) return failResult('missing_window', '找不到当前窗口');
        const selected = await showOpenDialog(dialog, owner, {
          title: '选择插件离线包',
          properties: ['openFile'],
          filters: [{ name: '插件离线包', extensions: ['zip'] }],
        });
        const archive = selected.filePaths[0];
        if (!selected.canceled && archive) await packages.install(id, archive);
      } else if (request.action === 'remove') {
        await packages.remove(id);
      } else {
        return failResult('invalid_action', '未知的插件包操作');
      }
    } catch (cause) {
      return failResult(
        request.action === 'install'
          ? 'plugin_package_install_failed'
          : 'plugin_package_remove_failed',
        cause instanceof Error ? cause.message : String(cause),
      );
    }
    return okResult(packages.status());
  });
}
