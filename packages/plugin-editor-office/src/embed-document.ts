import { ipcMain, session, type BrowserWindow, type Session, type WebContents, type WebPreferences } from 'electron';
import { extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createOpenDeskOfficeHost } from '@bitclub.ai/opendesk-office/office-host';
import type { PresentationProgramRequest } from '@bitclub.ai/opendesk-office/presentation-automation';
import { authorizeMcpSheetWrite } from '@bitclub.ai/opendesk-office/sheets-main';
import {
  createOfficeAICapabilityPack,
  OFFICE_PPT_MASTER_SKILL_PATH,
  type OfficeAICapabilityDependencies,
} from './ai-capabilities.js';
import {
  createOfficeToolBridge,
  type OfficeFormat,
  type OfficeGuest,
  type OfficeToolBridge,
} from './ai-bridge.js';

const formats = { '.docx': 'word', '.xlsx': 'sheets', '.pptx': 'slides' } as const;
type Format = OfficeFormat;
type PresentationRequest = Omit<
  PresentationProgramRequest,
  'currentBytes' | 'currentRevision'
> & { outputPath?: string };
type Host = {
  register(): void;
  attachWindow(window: BrowserWindow): void;
  configureWebPreferences(preferences: WebPreferences): void;
  activateContents(contents: WebContents): void;
  runPresentationProgram?(
    contents: WebContents,
    request: PresentationRequest,
  ): Promise<unknown>;
  requestCloseAll(): Promise<boolean>;
};
type PendingGuest = {
  host: Host;
  preload: string;
  path: string;
  kind: Format;
};
type OfficeDocumentAIDependencies = Pick<OfficeAICapabilityDependencies, 'focusedPath'> & {
  readonly resolveResource?: (
    relativePath: string,
  ) => string | null | undefined;
};

const autoSaveGuests = new Set<number>();
let autoSaveHandlerInstalled = false;
let hostRegistrationQueue = Promise.resolve();

function registerAutoSaveGuest(guest: WebContents): void {
  autoSaveGuests.add(guest.id);
  if (!autoSaveHandlerInstalled) {
    autoSaveHandlerInstalled = true;
    ipcMain.handle('app:get-auto-save-default', ({ sender }) =>
      autoSaveGuests.has(sender.id) ? { on: true, updatedAt: 0 } : undefined,
    );
  }
  guest.once('destroyed', () => autoSaveGuests.delete(guest.id));
}

/**
 * Office Host instances are window-scoped, but their IPC channels are global.
 * During registration, replace an existing handler for the same channel. The
 * host handlers resolve the actual sender and target, so keeping the newest
 * generic handler supports every live editor window.
 */
function registerOfficeHost(host: Host): Promise<void> {
  const registration = hostRegistrationQueue.then(() => {
    const originalHandle = ipcMain.handle;
    const replaceHandle = ((channel: string, listener: Parameters<typeof ipcMain.handle>[1]) => {
      ipcMain.removeHandler(channel);
      return originalHandle.call(ipcMain, channel, listener);
    }) as typeof ipcMain.handle;
    ipcMain.handle = replaceHandle;
    try {
      host.register();
    } finally {
      ipcMain.handle = originalHandle;
    }
  });
  hostRegistrationQueue = registration.catch(() => undefined);
  return registration;
}

function createOfficeGuest(
  contents: WebContents,
  attached: PendingGuest,
): OfficeGuest {
  return {
    contents,
    path: attached.path,
    kind: attached.kind,
    ...(attached.kind === 'sheets'
      ? {
          authorizeSave: () => authorizeMcpSheetWrite(contents.id, attached.path),
        }
      : {}),
    ...(attached.kind === 'slides'
      ? {
          presentation: async (request: Record<string, unknown>) => {
            if (!attached.host.runPresentationProgram) {
              throw new Error('PPT 编辑器尚未具备自动化能力');
            }
            return attached.host.runPresentationProgram(
              contents,
              request as PresentationRequest,
            );
          },
        }
      : {}),
  };
}

export function createOfficeDocumentEmbedder(
  window: BrowserWindow,
  mainOutputDir: string,
  configureSession: (editorSession: Session) => void,
  aiDependencies?: OfficeDocumentAIDependencies,
  options: { bridge?: OfficeToolBridge } = {},
) {
  const partition = 'office-editor';
  const editorSession = session.fromPartition(partition);
  configureSession(editorSession);
  const hosts = new Map<Format, Promise<Host>>();
  const pending = new Map<string, PendingGuest>();
  const authorized = new Map<string, PendingGuest>();
  const reusable = new Map<string, PendingGuest>();
  const prepared = new Map<string, { src: string; guest: PendingGuest }>();
  const preparing = new Map<string, Promise<{ src: string; partition: string }>>();
  const contents = window.webContents;
  const guests = new Set<WebContents>();
  const bridge = options.bridge ?? createOfficeToolBridge();

  contents.on('will-attach-webview', (event, preferences, params) => {
    const guest = pending.get(params.src) ?? reusable.get(params.src);
    if (!guest || params.partition !== partition ||
      preferences.preload || preferences.nodeIntegration ||
      preferences.contextIsolation === false || preferences.webSecurity === false ||
      params.allowpopups) {
      event.preventDefault();
      return;
    }
    pending.delete(params.src);
    authorized.set(params.src, guest);
    reusable.set(params.src, guest);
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
    let attached: PendingGuest | undefined;
    let bridgeAttached = false;
    const attachBridge = () => {
      if (!attached || bridgeAttached) return;
      bridge.attach(createOfficeGuest(guest, attached));
      bridgeAttached = true;
    };
    const initialUrl = guest.getURL();
    const initial = authorized.get(initialUrl);
    if (initial) {
      attached = initial;
      authorized.delete(initialUrl);
      attachBridge();
    }
    guests.add(guest);
    registerAutoSaveGuest(guest);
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
      attached ??= authorized.get(url);
      authorized.delete(url);
      if (attached) {
        attachBridge();
        attached.host.activateContents(guest);
      }
      else guest.close();
    });
  });

  return {
    async prepare(path: string): Promise<{ src: string; partition: string }> {
      const format = formats[extname(path).toLowerCase() as keyof typeof formats];
      if (!format) throw new Error('不支持此 Office 文件格式');
      const existing = prepared.get(path);
      if (existing) {
        pending.set(existing.src, existing.guest);
        return { src: existing.src, partition };
      }
      const inFlight = preparing.get(path);
      if (inFlight) return inFlight;
      const creating = (async () => {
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
            await registerOfficeHost(host);
            host.attachWindow(window);
            return host;
          })();
          hosts.set(format, hostPromise);
          void hostPromise.catch(() => hosts.delete(format));
        }
        const host = await hostPromise;
        url.searchParams.set('file', path);
        url.searchParams.set('session', randomUUID());
        const guest = { host, preload, path, kind: format };
        pending.set(url.href, guest);
        prepared.set(path, { src: url.href, guest });
        setTimeout(() => {
          if (!authorized.has(url.href) && !reusable.has(url.href)) {
            pending.delete(url.href);
          }
        }, 30_000).unref();
        return { src: url.href, partition };
      })();
      preparing.set(path, creating);
      try {
        return await creating;
      } finally {
        if (preparing.get(path) === creating) preparing.delete(path);
      }
    },
    async closeAll(): Promise<boolean> {
      for (const pendingHost of hosts.values()) {
        if (!await (await pendingHost).requestCloseAll()) return false;
      }
      return true;
    },
    createAICapabilityPack() {
      if (!aiDependencies) return undefined;
      const skillFilePath = aiDependencies.resolveResource?.(
        OFFICE_PPT_MASTER_SKILL_PATH,
      ) ?? undefined;
      return createOfficeAICapabilityPack({
        focusedPath: aiDependencies.focusedPath,
        ...(skillFilePath ? { skillFilePath } : {}),
        executor: {
          execute: (command, input, signal) => bridge.execute(
            command,
            input,
            aiDependencies.focusedPath,
            signal,
          ),
        },
      });
    },
    dispose() {
      if (!options.bridge) bridge.dispose();
    },
  };
}
