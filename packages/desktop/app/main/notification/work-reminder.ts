import { BrowserWindow, screen } from 'electron';
import { join } from 'node:path';
import type { TaskMeta } from '@ai-todo/tasks';
import { workReminderAt } from '../../shared/task-work';
import { logger } from '../logger';
import { getWorkAreaAtCursor } from '@ai-todo/platform';

export interface WorkReminderMonitorOptions {
  tick(): TaskMeta | undefined;
}

export interface WorkReminderMonitor {
  stop(): void;
}

export function startWorkReminderMonitor(
  options: WorkReminderMonitorOptions,
): WorkReminderMonitor {
  let reminder: BrowserWindow | undefined;
  let reminded = '';
  let stopped = false;

  const update = (): void => {
    if (stopped) return;
    try {
      const task = options.tick();
      const key = task?.workSession ? `${task.id}:${workReminderAt(task.workSession)}` : '';
      if (key === reminded) return;
      reminded = key;
      reminder?.destroy();
      reminder = undefined;
      if (!task) return;

      const area = getWorkAreaAtCursor(screen);
      const width = 350;
      const height = 166;
      const window = new BrowserWindow({
        width,
        height,
        x: area.x + area.width - width - 16,
        y: area.y + area.height - height - 16,
        show: false,
        frame: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        resizable: false,
        backgroundColor: '#ffffff',
        title: '处理提醒',
        webPreferences: {
          preload: join(__dirname, '../preload/index.cjs'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: false,
        },
      });
      reminder = window;
      window.once('closed', () => {
        if (reminder === window) reminder = undefined;
      });
      window.once('ready-to-show', () => {
        if (!stopped && !window.isDestroyed()) window.showInactive();
      });
      const devUrl = process.env['ELECTRON_RENDERER_URL'];
      void window
        .loadURL(
          `${devUrl ? devUrl.replace(/\/$/, '') + '/' : 'app://todo-list/index.html'}#/work-reminder`,
        )
        .catch((error) => {
          if (!window.isDestroyed()) {
            logger.warn(`work reminder: ${String(error)}`);
            window.destroy();
          }
        });
    } catch (error) {
      logger.warn(`task work timer: ${String(error)}`);
    }
  };

  update();
  const timer = setInterval(update, 1000);

  return {
    stop(): void {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      reminder?.destroy();
      reminder = undefined;
    },
  };
}
