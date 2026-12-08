import { test, expect } from '@playwright/test';
import { launchApp } from './helpers';

test('resource rows wrap, menus remain visible and security footer stays fixed', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await win.locator('.task-list__add-btn').waitFor();
    const id = await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '紧凑详情验收', metadata: { 说明: '长内容'.repeat(70) } });
      if (!task.ok) throw Error(task.message);
      for (let i = 0; i < 4; i++) await window.todoList.link.add({ todoId: task.data.id, title: '需求资料与交互说明 ' + i, url: 'file:///C:/reference.md' });
      location.hash = '/todo/' + task.data.id;
      return task.data.id;
    });
    const resources = win.locator('.editor-pane__section--resources');
    await expect(resources).toHaveCount(2);
    const attachment = resources.filter({ hasText: '附件' });
    await expect(attachment).toContainText('暂无附件');
    const box = await attachment.boundingBox();
    expect(box!.height).toBeLessThan(60);
    const values = win.locator('.task-extra-info__values');
    await expect.poll(() => values.evaluate(e => e.clientHeight)).toBeGreaterThan(25);
    expect(await values.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
    const priority = win.getByRole('button', { name: /^优先级：/ });
    await priority.click();
    const menu = win.getByRole('listbox', { name: '优先级' });
    await expect(menu).toBeVisible();
    const menuBox = await menu.boundingBox();
    const size = await win.evaluate(() => ({ height: innerHeight }));
    expect(menuBox!.x).toBeGreaterThanOrEqual(0);
    expect(menuBox!.y + menuBox!.height).toBeLessThanOrEqual(size.height);
    await win.keyboard.press('Escape');
    await win.screenshot({ path: test.info().outputPath('compact-resources.png') });
    await win.evaluate(() => { location.hash = '/settings'; });
    const settings = win.getByRole('dialog', { name: '设置', exact: true });
    await settings.getByRole('button', { name: '沙箱', exact: true }).click();
    const save = settings.getByRole('button', { name: '保存沙箱策略', exact: true });
    await expect(save).toBeInViewport();
    await settings.locator('.settings-security__body').evaluate(e => { e.scrollTop = e.scrollHeight; });
    await expect(save).toBeInViewport();
    await win.screenshot({ path: test.info().outputPath('security-footer.png') });
    await settings.locator('.settings-security__body').evaluate(e => { e.scrollTop = 0; });
    await win.screenshot({ path: test.info().outputPath('security-top.png') });
    await settings.getByRole('button', { name: '关闭', exact: true }).click();
    await win.evaluate(id => { location.hash = '/todo/' + id; }, id);
    await expect(win.locator('.editor-pane h1')).toHaveText('紧凑详情验收');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => !w.webContents.getURL().includes('#/compact'))!.setContentSize(1000, 720));
    const controls = win.locator('.editor-pane__meta');
    await win.locator('.editor-pane').evaluate(e => { e.style.width = '280px'; e.style.minWidth = '0'; });
    expect(await controls.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
    const picker = win.locator('.priority-picker');
    await picker.evaluate(e => { e.style.position = 'fixed'; e.style.right = '8px'; e.style.top = '100px'; e.style.zIndex = '1000'; });
    await priority.click();
    const rightMenu = await menu.boundingBox();
    const rightTrigger = await picker.boundingBox();
    expect(Math.abs(rightMenu!.x + rightMenu!.width - rightTrigger!.x - rightTrigger!.width)).toBeLessThan(2);
    await win.keyboard.press('Escape');
    await picker.evaluate(e => { e.removeAttribute('style'); });
    await win.screenshot({ path: test.info().outputPath('narrow-detail.png') });
    await win.evaluate(() => { location.hash = '/list/today'; });
    await win.getByRole('button', { name: '安排今日待办', exact: true }).click();
    await expect(win.getByRole('dialog', { name: '今日待办', exact: true })).toBeVisible();
  } finally { await app.close(); }
});

test('attachment actions stay on the same line while whole attachments wrap', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await win.locator('.task-list__add-btn').waitFor();
    await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '附件行布局验收' });
      if (!task.ok) throw Error(task.message);
      location.hash = '/todo/' + task.data.id;
    });
    const names = ['image.png.png', '需要保留完整操作入口的很长很长的图片附件名称.png'];
    await win.locator('.attachments-view input[type="file"]').setInputFiles(names.map(name => ({
      name, mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jJ1sAAAAASUVORK5CYII=', 'base64'),
    })));
    const items = win.locator('.attachments-view__item');
    await expect(items).toHaveCount(2);
    for (const width of [500, 280]) {
      await win.locator('.editor-pane').evaluate((e, width) => { e.style.width = `${width}px`; e.style.minWidth = '0'; }, width);
      for (const item of await items.all()) {
        const label = await item.locator('.attachments-view__name').boundingBox();
        const preview = await item.locator('.attachments-view__open').boundingBox();
        const remove = await item.locator('.attachments-view__remove').boundingBox();
        const chip = await item.boundingBox();
        expect(Math.abs(label!.y + label!.height / 2 - remove!.y - remove!.height / 2)).toBeLessThan(3);
        expect(Math.abs(preview!.y + preview!.height / 2 - remove!.y - remove!.height / 2)).toBeLessThan(3);
        expect(remove!.x + remove!.width).toBeLessThanOrEqual(chip!.x + chip!.width);
      }
      await win.screenshot({ path: test.info().outputPath(`attachments-${width}.png`) });
    }
  } finally { await app.close(); }
});
