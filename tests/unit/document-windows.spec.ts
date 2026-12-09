import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import {
  DocumentWindowManager,
  type DocumentWindowContext,
} from '../../packages/desktop/app/main/document-windows';
import type { DocumentWindowOpenReq } from '../../packages/contracts/src/ipc-schema';

class FakeWebContents extends EventEmitter {
  readonly id: number;

  constructor(id: number) {
    super();
    this.id = id;
  }

  setWindowOpenHandler = vi.fn();
}

class FakeBrowserWindow extends EventEmitter {
  static nextId = 1;
  static created: FakeBrowserWindow[] = [];

  readonly id = FakeBrowserWindow.nextId++;
  readonly webContents = new FakeWebContents(100 + this.id);
  destroyed = false;
  focused = false;
  shown = false;
  readonly loadURL = vi.fn(async () => undefined);

  constructor(public readonly options: Record<string, unknown>) {
    super();
    FakeBrowserWindow.created.push(this);
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  show(): void {
    this.shown = true;
  }

  focus(): void {
    this.focused = true;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit('closed');
  }
}

const request = (fileName: string): DocumentWindowOpenReq => ({
  todoId: 'todo-1',
  fileName,
  documentKind: fileName.endsWith('.xlsx') ? 'xlsx' : 'note_md',
  tabId: `d:${fileName}`,
});

const context = (fileName: string): DocumentWindowContext => ({
  ...request(fileName),
  taskTitle: '任务',
  isGroup: false,
  documentTitle: fileName.replace(/\.[^.]+$/, ''),
  conversation: {
    id: `conversation-${fileName}`,
    title: `任务 · ${fileName}`,
    createdAt: 1,
    updatedAt: 1,
    archived: false,
    permissionPreset: null,
    todoId: 'todo-1',
    documentFileName: fileName,
    documentKind: request(fileName).documentKind,
  },
});

describe('DocumentWindowManager', () => {
  it('opens one window per document and reuses it on a second open', () => {
    FakeBrowserWindow.created = [];
    const publishState = vi.fn();
    const manager = new DocumentWindowManager({
      BrowserWindow: FakeBrowserWindow as never,
      preloadPath: 'preload.cjs',
      iconPath: 'icon.png',
      isDevelopment: true,
      resolveContext: input => context(input.fileName),
      closeEditor: async () => true,
      publishState,
    });

    const first = manager.open(request('方案.md'));
    const second = manager.open(request('方案.md'));

    expect(second.windowId).toBe(first.windowId);
    expect(FakeBrowserWindow.created).toHaveLength(1);
    expect(FakeBrowserWindow.created[0]?.focused).toBe(true);
    expect(manager.contextForSender(
      FakeBrowserWindow.created[0]!.webContents.id,
    )?.fileName).toBe('方案.md');
    expect(publishState).toHaveBeenCalledWith({
      todoId: 'todo-1',
      fileName: '方案.md',
      open: true,
    });
  });

  it('allows different documents from different tasks to coexist', () => {
    FakeBrowserWindow.created = [];
    const manager = new DocumentWindowManager({
      BrowserWindow: FakeBrowserWindow as never,
      preloadPath: 'preload.cjs',
      iconPath: 'icon.png',
      isDevelopment: true,
      resolveContext: input => context(input.fileName),
      closeEditor: async () => true,
      publishState: vi.fn(),
    });

    manager.open(request('方案.md'));
    manager.open(request('预算.xlsx'));
    manager.open({ ...request('方案.md'), todoId: 'todo-2', tabId: 'd:方案.md' });

    expect(FakeBrowserWindow.created).toHaveLength(3);
    expect(manager.isOpen('todo-1', '方案.md')).toBe(true);
    expect(manager.isOpen('todo-1', '预算.xlsx')).toBe(true);
    expect(manager.isOpen('todo-2', '方案.md')).toBe(true);
  });

  it('cancels close when the editor refuses to exit', async () => {
    FakeBrowserWindow.created = [];
    const closeEditor = vi.fn(async () => false);
    const publishState = vi.fn();
    const manager = new DocumentWindowManager({
      BrowserWindow: FakeBrowserWindow as never,
      preloadPath: 'preload.cjs',
      iconPath: 'icon.png',
      isDevelopment: true,
      resolveContext: input => context(input.fileName),
      closeEditor,
      publishState,
    });
    const opened = manager.open(request('方案.md'));

    const senderId = FakeBrowserWindow.created.at(-1)!.webContents.id;
    await expect(manager.closeForSender(senderId)).resolves.toBe(false);
    expect(closeEditor).toHaveBeenCalledWith(senderId);
    expect(FakeBrowserWindow.created.find(window => window.id === opened.windowId)?.destroyed)
      .toBe(false);
    expect(publishState).not.toHaveBeenCalledWith(expect.objectContaining({ open: false }));
  });

  it('publishes closed state after the editor allows exit', async () => {
    FakeBrowserWindow.created = [];
    const publishState = vi.fn();
    const manager = new DocumentWindowManager({
      BrowserWindow: FakeBrowserWindow as never,
      preloadPath: 'preload.cjs',
      iconPath: 'icon.png',
      isDevelopment: true,
      resolveContext: input => context(input.fileName),
      closeEditor: async () => true,
      publishState,
    });
    manager.open(request('方案.md'));

    const senderId = FakeBrowserWindow.created.at(-1)!.webContents.id;
    await expect(manager.closeForSender(senderId)).resolves.toBe(true);
    expect(manager.isOpen('todo-1', '方案.md')).toBe(false);
    expect(publishState).toHaveBeenCalledWith({
      todoId: 'todo-1',
      fileName: '方案.md',
      open: false,
    });
  });
});
