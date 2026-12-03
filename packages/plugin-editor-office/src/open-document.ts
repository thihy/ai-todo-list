import { BrowserWindow, session } from 'electron';
import { basename, extname, join } from 'node:path';
import { createOpenDeskOfficeHost } from '@bitclub.ai/opendesk-office/office-host';

const formats = new Map([
  ['.docx', 'word'],
  ['.xlsx', 'sheets'],
  ['.pptx', 'slides'],
] as const);
type Extension = typeof formats extends Map<infer Key, unknown> ? Key : never;
type Format = 'word' | 'sheets' | 'slides';

interface OfficeHost {
  register(): void;
  attachWindow(window: BrowserWindow): void;
  activateContents(contents: BrowserWindow['webContents']): void;
  configureWebPreferences(preferences: Electron.WebPreferences): void;
  requestCloseAll(): Promise<boolean>;
}

export function createOfficeDocumentOpener(
  mainOutputDir: string,
  rendererUrl?: string,
  configureSession?: (editorSession: Electron.Session) => void,
) {
  const hosts = new Map<Format, Promise<OfficeHost>>();
  const windows = new Map<Format, {
    path: string;
    window: BrowserWindow;
    close: () => Promise<boolean>;
  }>();
  const editorSession = session.fromPartition('office-editor');
  configureSession?.(editorSession);

  const open = async (path: string): Promise<boolean> => {
    const format = formats.get(extname(path).toLowerCase() as Extension);
    if (!format) return false;
    const current = windows.get(format);
    if (current) {
      current.window.focus();
      if (current.path !== path) throw new Error('请先关闭当前同类型的 Office 文档');
      return true;
    }

    const page = `office-${format}.html`;
    const rendererFilePath = join(mainOutputDir, '../renderer', page);
    const rendererDevUrl = rendererUrl ? new URL(page, rendererUrl).href : undefined;
    let pendingHost = hosts.get(format);
    if (!pendingHost) {
      pendingHost = (async () => {
        const host: OfficeHost = await createOpenDeskOfficeHost(format, {
          rendererFilePath,
          rendererDevUrl,
          editorSession,
          mainOutputDir,
          preloadPath: join(mainOutputDir, '../preload', `office-${format}.cjs`),
        });
        host.register();
        return host;
      })();
      hosts.set(format, pendingHost);
    }
    const host = await pendingHost;
    if (windows.has(format)) throw new Error('已有同类型的 Office 文档正在打开');

    const preferences: Electron.WebPreferences = { session: editorSession };
    host.configureWebPreferences(preferences);
    const window = new BrowserWindow({
      title: basename(path),
      width: 1200,
      height: 800,
      show: false,
      webPreferences: preferences,
    });
    host.attachWindow(window);
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.on('will-redirect', event => event.preventDefault());
    window.webContents.on('dom-ready', () => host.activateContents(window.webContents));
    window.once('closed', () => windows.delete(format));

    let closing: Promise<boolean> | undefined;
    const close = () => closing ??= host.requestCloseAll().then(allowed => {
      if (allowed && !window.isDestroyed()) window.destroy();
      return allowed;
    }).finally(() => { closing = undefined; });
    windows.set(format, { path, window, close });
    window.on('close', event => {
      event.preventDefault();
      void close().catch(error => console.error(error));
    });

    try {
      if (rendererDevUrl) {
        const url = new URL(rendererDevUrl);
        url.searchParams.set('file', path);
        await window.loadURL(url.href);
      } else {
        await window.loadFile(rendererFilePath, { query: { file: path } });
      }
      window.show();
      return true;
    } catch (error) {
      window.destroy();
      throw error;
    }
  };
  return Object.assign(open, {
    async closeAll(): Promise<boolean> {
      for (const editor of windows.values()) {
        if (!(await editor.close())) return false;
      }
      return true;
    },
  });
}
