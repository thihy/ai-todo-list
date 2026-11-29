import { describe, expect, it, vi } from 'vitest';
import type {
  App,
  BrowserWindow,
  BrowserWindowConstructorOptions,
  Dialog,
  Event,
  Screen,
} from 'electron';
import {
  configureApplicationIdentity,
  createApplicationProtocolHandler,
  createMainWindow,
  focusFirstWindow,
  getWorkAreaAtCursor,
  hasExplicitUserDataArgument,
  installSingleInstanceGuard,
  registerPrivilegedApplicationSchemes,
  showOpenDialog,
} from '../../src/index.js';

describe('Electron platform adapters', () => {
  it('preserves userData for custom and packaged starts, but isolates development', () => {
    const makeApp = (isPackaged: boolean) => {
      const paths = new Map([
        ['userData', 'C:\\appdata\\AI待办'],
        ['appData', 'C:\\appdata'],
      ]);
      return {
        isPackaged,
        getPath: vi.fn((name: string) => paths.get(name)!),
        setPath: vi.fn((name: string, value: string) => paths.set(name, value)),
        setName: vi.fn(),
        setAppUserModelId: vi.fn(),
      };
    };
    const developmentApp = makeApp(false);
    const development = configureApplicationIdentity(
      developmentApp as unknown as App,
      {
        productName: 'AI Todo',
        appUserModelId: 'com.example.todo',
        developmentUserDataName: 'AI Todo-dev',
        customUserData: false,
      },
    );

    expect(development).toEqual({
      userDataPath: expect.stringMatching(/AI Todo-dev$/),
      mode: 'development',
    });
    expect(developmentApp.setName).toHaveBeenCalledWith('AI Todo');
    expect(developmentApp.setAppUserModelId).toHaveBeenCalledWith('com.example.todo');

    const customApp = makeApp(false);
    expect(configureApplicationIdentity(
      customApp as unknown as App,
      {
        productName: 'AI Todo',
        appUserModelId: 'com.example.todo',
        developmentUserDataName: 'AI Todo-dev',
        customUserData: true,
      },
    ).mode).toBe('custom');
    expect(customApp.setPath).toHaveBeenLastCalledWith(
      'userData',
      'C:\\appdata\\AI待办',
    );

    expect(hasExplicitUserDataArgument(
      { getSwitchValue: name => name === 'user-data-dir' ? 'C:\\tmp' : '' },
      [],
    )).toBe(true);
    expect(hasExplicitUserDataArgument(
      { getSwitchValue: () => '' },
      ['--user-data-dir=C:\\tmp'],
    )).toBe(true);
  });

  it('owns the single-instance listener and forwards only the second argv', () => {
    let listener: (event: Event, argv: string[]) => void = () => undefined;
    const app = {
      requestSingleInstanceLock: vi.fn(() => true),
      on: vi.fn((_event: string, next: typeof listener) => {
        listener = next;
      }),
      off: vi.fn(),
      quit: vi.fn(),
    } as unknown as App;
    const onSecondInstance = vi.fn();
    const guard = installSingleInstanceGuard(app, { onSecondInstance });

    listener({} as Event, ['--toggle-floating']);
    expect(onSecondInstance).toHaveBeenCalledWith(['--toggle-floating']);

    guard.dispose();
    guard.dispose();
    expect(app.off).toHaveBeenCalledOnce();
  });

  it('registers both privileged schemes and blocks protocol path traversal', async () => {
    const protocol = { registerSchemesAsPrivileged: vi.fn() };
    registerPrivilegedApplicationSchemes(protocol);
    expect(protocol.registerSchemesAsPrivileged).toHaveBeenCalledWith([
      expect.objectContaining({ scheme: 'app' }),
      expect.objectContaining({ scheme: 'attachment' }),
    ]);

    const fetchFile = vi.fn(async (path: string) => new Response(path));
    const handle = createApplicationProtocolHandler({
      rendererRoot: 'C:\\app\\renderer',
      resolveAsset: relativePath => relativePath === 'plugin.js'
        ? 'C:\\plugins\\plugin.js'
        : undefined,
      fetchFile,
    });

    const pluginResponse = await handle(new Request('app://todo-list/plugin.js'));
    expect(await pluginResponse.text()).toBe('C:\\plugins\\plugin.js');
    expect(fetchFile).toHaveBeenLastCalledWith('C:\\plugins\\plugin.js');

    const traversal = await handle(new Request('app://todo-list/%5C..%5Csecrets'));
    expect(traversal.status).toBe(404);
    expect(fetchFile).toHaveBeenCalledOnce();
  });

  it('creates the secure main window and owns open/window navigation behavior', () => {
    const window = {
      loadURL: vi.fn(async () => undefined),
      show: vi.fn(),
      focus: vi.fn(),
      restore: vi.fn(),
      isMinimized: vi.fn(() => true),
      webContents: {
        setWindowOpenHandler: vi.fn(),
      },
    };
    const Window = class {
      static latest: typeof window;
      loadURL = window.loadURL;
      webContents = window.webContents;
      constructor(readonly options: BrowserWindowConstructorOptions) {
        Window.latest = window;
      }
    };
    createMainWindow({
      BrowserWindow: Window as unknown as typeof BrowserWindow,
      preloadPath: 'C:\\app\\preload.cjs',
      iconPath: 'C:\\app\\icon.ico',
      isDevelopment: true,
      rendererUrl: 'http://localhost:8001',
    });

    expect(Window.latest).toBe(window);
    expect(window.loadURL).toHaveBeenCalledWith('http://localhost:8001');
    expect(window.webContents.setWindowOpenHandler).toHaveBeenCalledOnce();
    expect(focusFirstWindow([window as unknown as BrowserWindow])).toBe(true);
    expect(window.restore).toHaveBeenCalledOnce();
    expect(window.show).toHaveBeenCalledOnce();
    expect(window.focus).toHaveBeenCalledOnce();
  });

  it('targets native dialogs at their owning window and resolves cursor work area', async () => {
    const selected = {
      canceled: false,
      filePaths: ['C:\\docs'],
    };
    const dialog = {
      showOpenDialog: vi.fn(async () => selected),
    } as unknown as Dialog;
    const owner = {} as BrowserWindow;
    await expect(showOpenDialog(dialog, owner, {
      properties: ['openDirectory'],
    })).resolves.toBe(selected);
    expect(dialog.showOpenDialog).toHaveBeenCalledWith(owner, {
      properties: ['openDirectory'],
    });

    const workArea = { x: 1, y: 2, width: 800, height: 600 };
    const screen = {
      getCursorScreenPoint: vi.fn(() => ({ x: 5, y: 6 })),
      getDisplayNearestPoint: vi.fn(() => ({ workArea })),
    } as unknown as Screen;
    expect(getWorkAreaAtCursor(screen)).toBe(workArea);
    expect(screen.getDisplayNearestPoint).toHaveBeenCalledWith({ x: 5, y: 6 });
  });
});
