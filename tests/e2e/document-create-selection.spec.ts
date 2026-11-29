import { test, expect } from '@playwright/test';
import { resolve } from 'node:path';
import { launchApp } from './helpers';

test('new documents open their own editor and reveal the selected tab', async () => {
  test.setTimeout(90_000);
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    const todoId = await win.evaluate(async () => {
      const today = new Date().toLocaleDateString('sv-SE');
      await window.todoList.settings.set({ lastPlanGuideDate: today });
      const task = await window.todoList.todo.create({ title: '新建文档标签回归' });
      if (!task.ok) throw Error('Failed to create task');
      const todoId = task.data.id;
      for (let i = 0; i < 10; i++) {
        const note = await window.todoList.document.create({ todoId, title: `A very long document tab ${i}` });
        if (!note.ok) throw Error('Failed to create test note');
      }
      location.hash = `/todo/${todoId}`;
      return todoId;
    });
    const add = win.getByRole('button', { name: '新增文档', exact: true });
    const progress = win.getByRole('tab', { name: '进展', exact: true });
    await expect(progress).toHaveAttribute('aria-selected', 'true');
    const guide = win.getByRole('dialog', { name: '今日待办', exact: true });
    if (await guide.isVisible()) await guide.getByRole('button', { name: '关闭', exact: true }).click();
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, resolve('out/document-plugins/drawing'));
    const pluginStatus = await win.evaluate(() => window.todoList.app.documentPlugins({ action: 'status' }));
    if (pluginStatus.ok && pluginStatus.data.managed) {
      await win.evaluate(() => { location.hash = '/settings'; });
      const settings = win.getByRole('dialog', { name: '设置', exact: true });
      await settings.getByRole('button', { name: '插件管理' }).click();
      const drawing = settings.getByRole('region', { name: 'Excalidraw' });
      await drawing.getByRole('button', { name: '从本地安装' }).click();
      await expect(drawing.getByText('已安装', { exact: true })).toBeVisible();
      await settings.getByRole('button', { name: '关闭', exact: true }).click();
      await win.evaluate(id => { location.hash = `/todo/${id}`; }, todoId);
    }

    for (const [menu, title, editor] of [
      ['Markdown文档', '文档', '.md-editor'],
      ['绘图', '绘图', '.docs-workspace__excalidraw .excalidraw'],
      ['绘图', '绘图_1', '.docs-workspace__excalidraw .excalidraw'],
      ['Markdown文档', '文档_1', '.md-editor'],
      ['绘图', '绘图_2', '.docs-workspace__excalidraw .excalidraw'],
      ['Markdown文档', '文档_2', '.md-editor'],
    ]) {
      if (title === '绘图_2') {
        await win.locator('.docs-workspace').getByRole('button', { name: /全屏/ }).click();
        await expect(win.getByText('退出全屏', { exact: true })).toBeVisible();
      }
      await add.click();
      await win.getByRole('button', { name: menu, exact: true }).click();
      const tab = win.locator(`[role="tab"][title="${title}"]`);
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      await expect(win.locator(`.docs-workspace__editor ${editor}`)).toBeVisible();
      await expect.poll(() => tab.evaluate(element => {
        const tab = element.getBoundingClientRect();
        const strip = element.parentElement!.getBoundingClientRect();
        return tab.left >= strip.left - 1 && tab.right <= strip.right + 1;
      })).toBe(true);
    }

    await expect.poll(() => win.evaluate(async id => {
      const task = await window.todoList.todo.get(id);
      return task.ok ? task.data?.selectedDocTab : null;
    }, todoId)).toBe('d:文档_2.md');
    await win.getByText('退出全屏', { exact: true }).click();
    await expect(win.locator('[role="tab"][title="文档_2"]')).toHaveAttribute('aria-selected', 'true');
  } finally {
    await app.close();
  }
});
