import { expect, test } from '@playwright/test';
import { launchApp } from './helpers';

test('the task list scales with fullscreen width and its divider tracks rendered pixels', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    const setWindow = (fullScreen: boolean) => app.evaluate(({ BrowserWindow }, fullScreen) => {
      const main = BrowserWindow.getAllWindows().find(window => !window.webContents.getURL().endsWith('#/compact'))!;
      main.setFullScreen(fullScreen);
      if (!fullScreen) {
        main.unmaximize();
        main.setContentSize(1000, 700);
      }
    }, fullScreen);
    await setWindow(false);
    const list = win.locator('.task-list-panel');
    const width = () => list.evaluate(element => element.getBoundingClientRect().width);
    await expect.poll(() => win.evaluate(() => innerWidth)).toBe(1000);
    const windowedWidth = await width();
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().find(window => !window.webContents.getURL().endsWith('#/compact'))!.maximize();
    });
    await expect.poll(width).toBeGreaterThan(windowedWidth);
    await setWindow(false);
    await expect.poll(width).toBe(windowedWidth);
    await setWindow(true);
    await expect.poll(() => win.evaluate(() => innerWidth)).toBeGreaterThan(1000);
    await expect.poll(width).toBeGreaterThan(windowedWidth);
    const initial = await width();
    const divider = (await win.locator('.master-detail .pane-divider').boundingBox())!;
    await win.mouse.move(divider.x + divider.width / 2, divider.y + divider.height / 2);
    await win.mouse.down();
    await win.mouse.move(divider.x + divider.width / 2 - 35, divider.y + divider.height / 2);
    await win.mouse.up();
    await expect.poll(width).toBeCloseTo(initial - 35, 0);
    await setWindow(false);
    await expect.poll(() => win.evaluate(() => innerWidth)).toBe(1000);
    await expect.poll(width).toBeLessThan(initial - 35);
  } finally { await app.close(); }
});
