import { expect, test } from '@playwright/test';
import { launchApp } from './helpers';

test('compact rows reclaim action space until hovered or focused with the keyboard', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    test.setTimeout(60000);
    const title = '用来验证紧凑列表标题是否充分使用剩余空间的长任务名称';
    await win.evaluate(async (title) => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const result = await window.todoList.todo.create({ title });
      if (!result.ok) throw Error(result.message);
      location.hash = '/todo/' + result.data.id;
    }, title);
    await win.getByRole('button', { name: '紧凑视图', exact: true }).first().click();
    const row = win.locator('.task-list--compact .task-row').filter({ hasText: title });
    const actions = row.locator('.task-row__actions');
    const titleWidth = () => row.locator('.task-row__title').evaluate((element) => element.getBoundingClientRect().width);
    const start = row.getByRole('button', { name: '开始处理' });
    await expect(actions).toBeHidden();
    const fullWidth = await titleWidth();
    const startBounds = await start.boundingBox();
    await row.hover();
    await expect(actions).toBeVisible();
    expect(await titleWidth()).toBeLessThan(fullWidth - 20);
    expect(await start.boundingBox()).toEqual(startBounds);
    await win.mouse.move(1, 1);
    await expect(actions).toBeHidden();
    await expect.poll(titleWidth).toBe(fullWidth);
    await win.keyboard.press('Tab');
    await row.focus();
    await expect(actions).toBeVisible();
  } finally { await app.close(); }
});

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
