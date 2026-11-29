import { statSync } from 'node:fs';
import { userInfo } from 'node:os';
import { basename, extname } from 'node:path';
import { app, BrowserWindow, dialog, Menu } from 'electron';
import * as composerInbox from '../ai/composer-inbox';
import { logger } from '../logger';
import { showAbout, popupCategory } from '../menu';
import { registerScreenshotHandlers } from '../screenshot/handlers';
import { failResult, okResult, register } from './router';

const TITLEBAR_OVERLAY_LIGHT = { color: '#D5D8DE', symbolColor: '#1A1D21' };
const TITLEBAR_OVERLAY_DIM = { color: '#B5BAC2', symbolColor: '#1A1D21' };

export interface AppShellHandlerDeps {
  rootDir: string;
  getMainWindow: () => BrowserWindow | null;
  markQuitting: () => void;
}

export function registerAppShellHandlers(deps: AppShellHandlerDeps): void {
  registerScreenshotHandlers(deps.rootDir, deps.getMainWindow);
  register('app.popupMenu', async () => {
    try {
      const menu = Menu.getApplicationMenu();
      const win = BrowserWindow.getFocusedWindow() ?? undefined;
      menu?.popup({ window: win });
      return okResult(undefined);
    } catch (err) {
      return failResult('popup_menu_failed', (err as Error).message);
    }
  });
  register('app.popupMenuCategory', async (_e, req) => {
    try {
      const win = BrowserWindow.getFocusedWindow() ?? undefined;
      popupCategory(req.category as never, win);
      return okResult(undefined);
    } catch (err) {
      return failResult('popup_menu_failed', (err as Error).message);
    }
  });
  register('app.pickFile', async (_e, _req) => {
    try {
      const win = BrowserWindow.getFocusedWindow() ?? undefined;
      const res = await dialog.showOpenDialog(win as never, {
        title: '选择要附加的文件',
        properties: ['openFile'],
      });
      if (res.canceled || res.filePaths.length === 0) {
        return okResult({ canceled: true });
      }
      const filePath = res.filePaths[0]!;
      const name = basename(filePath);
      const ext = extname(filePath).toLowerCase();
      const mime = mimeFromExt(ext);
      const stat = statSync(filePath);
      const result = await composerInbox.copyPathToInbox(deps.rootDir, filePath, name, mime, null);
      return okResult({
        canceled: false,
        path: result.path,
        name: result.name,
        mime: result.mime,
        size: result.size ?? stat.size,
      });
    } catch (err) {
      return failResult('pick_file_failed', (err as Error).message);
    }
  });
  register('ai.attachment.importBlob', async (_e, req) => {
    try {
      const match = /^data:([^;,]+)?(?:;base64)?,(.*)$/s.exec(req.dataUrl);
      if (!match) {
        return failResult('bad_data_url', 'dataUrl 格式不正确');
      }
      const mime = match[1] || req.mime || 'application/octet-stream';
      const buf = Buffer.from(match[2] ?? '', 'base64');
      const result = await composerInbox.writeBlobToInbox(
        deps.rootDir,
        req.name,
        mime,
        buf,
        req.conversationId,
      );
      return okResult({
        path: result.path,
        name: result.name,
        mime: result.mime,
        size: result.size,
      });
    } catch (err) {
      return failResult('import_blob_failed', (err as Error).message);
    }
  });
  register('ai.attachment.relinkDraft', async (_e, req) => {
    try {
      if (!req.conversationId || !Array.isArray(req.paths)) {
        return okResult(undefined);
      }
      await composerInbox.relinkDraft(deps.rootDir, req.conversationId, req.paths);
      return okResult(undefined);
    } catch (err) {
      return failResult('relink_draft_failed', (err as Error).message);
    }
  });
  register('app.action', async (_e, req) => {
    try {
      if (req.action === 'quit') {
        deps.markQuitting();
        app.quit();
      } else if (req.action === 'about') {
        await showAbout();
      } else if (req.action === 'checkUpdate') {
        return failResult('offline_policy', '在线更新已禁用，请使用离线安装包升级。');
      }
      return okResult(undefined);
    } catch (err) {
      return failResult('app_action_failed', (err as Error).message);
    }
  });
  register('app.osUser', async () => {
    try {
      const username = userInfo().username ?? null;
      return okResult({ username });
    } catch (err) {
      return failResult('os_user_failed', (err as Error).message);
    }
  });
  register('app.setTitleBarOverlay', (_e, req) => {
    try {
      if (process.platform === 'darwin') {
        return Promise.resolve(okResult(undefined));
      }
      const win = deps.getMainWindow();
      if (!win || win.isDestroyed()) {
        return Promise.resolve(okResult(undefined));
      }
      win.setTitleBarOverlay(req.dim ? TITLEBAR_OVERLAY_DIM : TITLEBAR_OVERLAY_LIGHT);
      return Promise.resolve(okResult(undefined));
    } catch (err) {
      return Promise.resolve(failResult('set_title_bar_overlay_failed', (err as Error).message));
    }
  });
  logger.info('app.* handlers registered');
}

function mimeFromExt(ext: string): string {
  const map: Record<string, string> = {
    '.txt': 'text/plain',
    '.md': 'text/markdown',
    '.markdown': 'text/markdown',
    '.json': 'application/json',
    '.jsonl': 'application/jsonl',
    '.log': 'text/plain',
    '.csv': 'text/csv',
    '.tsv': 'text/tab-separated-values',
    '.xml': 'application/xml',
    '.yaml': 'application/yaml',
    '.yml': 'application/yaml',
    '.html': 'text/html',
    '.htm': 'text/html',
    '.css': 'text/css',
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.cjs': 'text/javascript',
    '.ts': 'text/typescript',
    '.tsx': 'text/typescript',
    '.jsx': 'text/javascript',
    '.py': 'text/x-python',
    '.rb': 'text/x-ruby',
    '.rs': 'text/x-rust',
    '.go': 'text/x-go',
    '.java': 'text/x-java',
    '.kt': 'text/x-kotlin',
    '.swift': 'text/x-swift',
    '.c': 'text/x-c',
    '.h': 'text/x-c',
    '.cpp': 'text/x-c++',
    '.hpp': 'text/x-c++',
    '.sh': 'text/x-shellscript',
    '.bash': 'text/x-shellscript',
    '.zsh': 'text/x-shellscript',
    '.sql': 'text/x-sql',
    '.toml': 'application/toml',
    '.ini': 'text/plain',
    '.conf': 'text/plain',
    '.env': 'text/plain',
  };
  return map[ext] ?? 'application/octet-stream';
}
