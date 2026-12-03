// System tray with inbox / pause watcher / quit.

import { Menu, Tray, app, BrowserWindow } from 'electron';
import { logger } from '../logger';

export class TrayController {
  private tray: Tray | null = null;
  private onPauseClipboard: () => void = () => {};
  private clipboardPaused = false;
  private onCompact: () => void = () => {};
  private compactVisible: () => boolean = () => false;

  setCompactHandler(handler: () => void, visible: () => boolean = () => false): void {
    this.onCompact = handler;
    this.compactVisible = visible;
    this.refreshMenu();
  }

  constructor(private iconPath: string) {}

  setHandlers(onPauseClipboard: () => void): void {
    this.onPauseClipboard = onPauseClipboard;
    this.refreshMenu();
  }

  setClipboardPaused(paused: boolean): void {
    this.clipboardPaused = paused;
    this.refreshMenu();
  }

  refreshMenu(): boolean {
    if (!this.tray) return false;
    const menu = Menu.buildFromTemplate([
      { label: 'AI待办', enabled: false },
      { type: 'separator' },
      { label: '显示主窗口', click: () => this.focusInbox() },
      { label: this.compactVisible() ? '隐藏悬浮窗' : '显示悬浮窗', click: () => this.onCompact() },
      { type: 'separator' },
      {
        label: this.clipboardPaused ? '已暂停 · 剪贴板监听' : '暂停剪贴板监听',
        click: () => this.onPauseClipboard(),
      },
      { type: 'separator' },
      { label: '设置', click: () => this.focusInbox('settings') },
      { label: '退出', click: () => app.quit() },
    ]);
    this.tray.setContextMenu(menu);
    return true;
  }

  private focusInbox(route?: string): void {
    const all = BrowserWindow.getAllWindows();
    const main = all.find((w) => !w.isDestroyed() && w.getSize()[0] >= 800);
    if (main) {
      if (main.isMinimized()) main.restore();
      main.show();
      main.focus();
      if (route) {
        main.webContents.send('app:navigate', { route });
      }
    } else {
      app.emit('activate');
    }
  }

  install(): void {
    try {
      this.tray = new Tray(this.iconPath);
      this.refreshMenu();
      this.tray.setToolTip('AI待办');
      // Clicking the tray icon shows the main window, matching the usual
      // show/restore behavior users expect from tray applications.
      this.tray.on('click', () => this.focusInbox());
      logger.info('tray installed');
    } catch (err) {
      logger.error(`tray install failed: ${(err as Error).message}`);
    }
  }

  destroy(): void {
    this.tray?.destroy();
    this.tray = null;
  }
}
