import type {
  BrowserWindow,
  BrowserWindowConstructorOptions,
} from 'electron';

type BrowserWindowConstructor = new (
  options: BrowserWindowConstructorOptions,
) => BrowserWindow;

export const MAIN_TITLEBAR_OVERLAY = { color: '#00000000', symbolColor: '#4A4F57' } as const;

export interface MainWindowOptions {
  readonly BrowserWindow: BrowserWindowConstructor;
  readonly preloadPath: string;
  readonly iconPath: string;
  readonly isDevelopment: boolean;
  readonly rendererUrl?: string;
  readonly productionUrl?: string;
}

export function createMainWindow(options: MainWindowOptions): BrowserWindow {
  const {
    BrowserWindow: Window,
    preloadPath,
    iconPath,
    isDevelopment,
  } = options;
  const window = new Window({
    width: 1280,
    height: 800,
    minWidth: 720,
    minHeight: 600,
    show: false,
    backgroundColor: '#FFFFFF',
    title: isDevelopment ? 'AI待办（DEV）' : 'AI待办',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      ...MAIN_TITLEBAR_OVERLAY,
      height: 44,
    },
    autoHideMenuBar: true,
    icon: iconPath,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
      additionalArguments: isDevelopment ? ['--todo-list-dev'] : [],
    },
  });

  const target = options.rendererUrl ??
    options.productionUrl ??
    'app://todo-list/index.html';
  void window.loadURL(target);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  return window;
}
