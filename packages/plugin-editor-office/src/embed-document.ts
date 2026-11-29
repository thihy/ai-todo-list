import { ipcMain, session, type BrowserWindow, type Session, type WebContents, type WebPreferences } from 'electron';
import { extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createOpenDeskOfficeHost } from '@bitclub.ai/opendesk-office/office-host';

const formats = { '.docx': 'word', '.xlsx': 'sheets', '.pptx': 'slides' } as const;
type Format = typeof formats[keyof typeof formats];
type Host = {
  register(): void;
  attachWindow(window: BrowserWindow): void;
  configureWebPreferences(preferences: WebPreferences): void;
  activateContents(contents: WebContents): void;
  requestCloseAll(): Promise<boolean>;
};

export function createOfficeDocumentEmbedder(
  window: BrowserWindow,
  mainOutputDir: string,
  configureSession: (editorSession: Session) => void,
) {
  const partition = 'office-editor';
  const editorSession = session.fromPartition(partition);
  configureSession(editorSession);
  const hosts = new Map<Format, Promise<Host>>();
  const pending = new Map<string, { host: Host; preload: string }>();
  const authorized = new Map<string, Host>();
  const contents = window.webContents;
  const guests = new Set<WebContents>();
  const autoSaveChannel = 'app:get-auto-save-default';
  ipcMain.handle(autoSaveChannel, ({ sender }) =>
    guests.has(sender) ? { on: true, updatedAt: 0 } : undefined,
  );
  contents.once('destroyed', () => ipcMain.removeHandler(autoSaveChannel));

  contents.on('will-attach-webview', (event, preferences, params) => {
    const guest = pending.get(params.src);
    if (!guest || params.partition !== partition ||
      preferences.preload || preferences.nodeIntegration ||
      preferences.contextIsolation === false || preferences.webSecurity === false ||
      params.allowpopups) {
      event.preventDefault();
      return;
    }
    pending.delete(params.src);
    authorized.set(params.src, guest.host);
    guest.host.configureWebPreferences(preferences);
    Object.assign(preferences, {
      preload: guest.preload,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      webviewTag: false,
    });
  });

  contents.on('did-attach-webview', (_event, guest) => {
    guests.add(guest);
    guest.once('destroyed', () => guests.delete(guest));
    guest.on('before-input-event', (_event, input) => {
      if (!guest.getURL().startsWith('app://todo-list/office-slides.html?')) return;
      const key = input.key.toLowerCase();
      const clipboardShortcut = (input.control || input.meta) && !input.alt && !input.shift &&
        (key === 'c' || key === 'v');
      // The editor handles element and text clipboard shortcuts in context.
      guest.setIgnoreMenuShortcuts(clipboardShortcut);
    });
    guest.setWindowOpenHandler(() => ({ action: 'deny' }));
    guest.on('will-navigate', event => event.preventDefault());
    guest.on('will-redirect', event => event.preventDefault());
    guest.once('dom-ready', () => {
      const url = guest.getURL();
      const host = authorized.get(url);
      authorized.delete(url);
      if (host) host.activateContents(guest);
      else guest.close();
    });
  });

  return {
    async prepare(path: string): Promise<{ src: string; partition: string }> {
      const format = formats[extname(path).toLowerCase() as keyof typeof formats];
      if (!format) throw new Error('不支持此 Office 文件格式');
      const page = `office-${format}.html`;
      const url = new URL(page, 'app://todo-list/');
      const preload = join(mainOutputDir, '../preload', `office-${format}.cjs`);
      let hostPromise = hosts.get(format);
      if (!hostPromise) {
        hostPromise = (async () => {
          const host: Host = await createOpenDeskOfficeHost(format, {
            rendererFilePath: join(mainOutputDir, '../renderer', page),
            rendererDevUrl: url.href,
            editorSession,
            mainOutputDir,
            preloadPath: preload,
          });
          host.register();
          host.attachWindow(window);
          return host;
        })();
        hosts.set(format, hostPromise);
        void hostPromise.catch(() => hosts.delete(format));
      }
      const host = await hostPromise;
      url.searchParams.set('file', path);
      url.searchParams.set('session', randomUUID());
      pending.set(url.href, { host, preload });
      setTimeout(() => {
        pending.delete(url.href);
        authorized.delete(url.href);
      }, 30_000).unref();
      return { src: url.href, partition };
    },
    async closeAll(): Promise<boolean> {
      for (const pendingHost of hosts.values()) {
        if (!await (await pendingHost).requestCloseAll()) return false;
      }
      return true;
    },
  };
}
