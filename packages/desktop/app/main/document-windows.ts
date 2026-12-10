import type {
  BrowserWindow,
  BrowserWindowConstructorOptions,
  WebPreferences,
} from 'electron';
import type {
  AIConversation,
  DocumentWindowOpenReq,
} from '../shared/ipc-schema';

type BrowserWindowConstructor = new (
  options: BrowserWindowConstructorOptions,
) => BrowserWindow;

export interface DocumentWindowContext {
  todoId: string;
  fileName: string;
  documentKind: string;
  tabId: string;
  taskTitle: string;
  isGroup: boolean;
  documentTitle: string;
  conversation: AIConversation;
}

export interface DocumentWindowManagerOptions {
  readonly BrowserWindow: BrowserWindowConstructor;
  readonly preloadPath: string;
  readonly iconPath: string;
  readonly isDevelopment: boolean;
  readonly rendererUrl?: string;
  readonly productionUrl?: string;
  readonly resolveContext: (request: DocumentWindowOpenReq) => DocumentWindowContext;
  readonly closeEditor: (senderId: number) => Promise<boolean>;
  readonly publishState: (state: {
    todoId: string;
    fileName: string;
    open: boolean;
  }) => void;
}

interface DocumentWindowRecord {
  readonly key: string;
  readonly window: BrowserWindow;
  readonly context: DocumentWindowContext;
  readonly senderId: number;
  closing?: Promise<boolean>;
}

function documentKey(todoId: string, fileName: string): string {
  return `${todoId}\0${fileName}`;
}

function documentWindowUrl(rendererUrl: string | undefined, productionUrl: string | undefined): string {
  const url = new URL(rendererUrl ?? productionUrl ?? 'app://todo-list/index.html');
  url.hash = '/document-window';
  return url.href;
}

export class DocumentWindowManager {
  private readonly byKey = new Map<string, DocumentWindowRecord>();
  private readonly bySender = new Map<number, DocumentWindowRecord>();
  private readonly forceClose = new Set<number>();

  constructor(private readonly options: DocumentWindowManagerOptions) {}

  open(request: DocumentWindowOpenReq): { windowId: number } {
    const key = documentKey(request.todoId, request.fileName);
    const existing = this.byKey.get(key);
    if (existing && !existing.window.isDestroyed()) {
      existing.window.show();
      existing.window.focus();
      this.options.publishState({
        todoId: existing.context.todoId,
        fileName: existing.context.fileName,
        open: true,
      });
      return { windowId: existing.window.id };
    }

    const context = this.options.resolveContext(request);
    const webPreferences: WebPreferences = {
      preload: this.options.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
      additionalArguments: this.options.isDevelopment ? ['--todo-list-dev'] : [],
    };
    const window = new this.options.BrowserWindow({
      width: 1440,
      height: 900,
      minWidth: 900,
      minHeight: 600,
      show: false,
      backgroundColor: '#FFFFFF',
      title: `${context.taskTitle} · ${context.documentTitle}`,
      autoHideMenuBar: true,
      icon: this.options.iconPath,
      webPreferences,
    });
    const record: DocumentWindowRecord = {
      key,
      window,
      context,
      senderId: window.webContents.id,
    };
    this.byKey.set(key, record);
    this.bySender.set(record.senderId, record);
    this.options.publishState({
      todoId: context.todoId,
      fileName: context.fileName,
      open: true,
    });

    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.on('will-redirect', event => event.preventDefault());
    window.on('page-title-updated', event => event.preventDefault());
    window.once('ready-to-show', () => window.show());
    window.on('close', event => {
      if (this.forceClose.has(window.id) || window.isDestroyed()) return;
      event.preventDefault();
      void this.closeRecord(record);
    });
    window.once('closed', () => {
      this.forceClose.delete(window.id);
      this.bySender.delete(record.senderId);
      if (this.byKey.get(key) === record) this.byKey.delete(key);
      this.options.publishState({
        todoId: record.context.todoId,
        fileName: record.context.fileName,
        open: false,
      });
    });

    void window.loadURL(documentWindowUrl(
      this.options.rendererUrl,
      this.options.productionUrl,
    )).catch(error => {
      if (!window.isDestroyed()) window.destroy();
      console.error('[document-window] failed to load', error);
    });
    return { windowId: window.id };
  }

  contextForSender(senderId: number): DocumentWindowContext | null {
    return this.bySender.get(senderId)?.context ?? null;
  }

  isOpen(todoId: string, fileName: string): boolean {
    const record = this.byKey.get(documentKey(todoId, fileName));
    return !!record && !record.window.isDestroyed();
  }

  isManagedSender(senderId: number): boolean {
    return this.bySender.has(senderId);
  }

  closeForSender(senderId: number): Promise<boolean> {
    const record = this.bySender.get(senderId);
    if (!record) return Promise.resolve(false);
    return this.closeRecord(record);
  }

  async closeAll(): Promise<boolean> {
    for (const record of [...this.byKey.values()]) {
      if (!await this.closeRecord(record)) return false;
    }
    return true;
  }

  destroyAll(): void {
    for (const record of [...this.byKey.values()]) {
      if (record.window.isDestroyed()) continue;
      this.forceClose.add(record.window.id);
      record.window.destroy();
    }
  }

  private closeRecord(record: DocumentWindowRecord): Promise<boolean> {
    if (record.window.isDestroyed()) return Promise.resolve(true);
    record.closing ??= (async () => {
      if (!await this.options.closeEditor(record.senderId)) return false;
      if (!record.window.isDestroyed()) {
        this.forceClose.add(record.window.id);
        record.window.destroy();
      }
      return true;
    })().finally(() => {
      record.closing = undefined;
    });
    return record.closing;
  }
}

export function createDocumentWindowManager(
  options: DocumentWindowManagerOptions,
): DocumentWindowManager {
  return new DocumentWindowManager(options);
}
