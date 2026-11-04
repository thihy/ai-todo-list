import { test, expect } from '@playwright/test';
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

    for (const [menu, title, editor] of [
      ['Markdown文档', '文档', '.md-editor'],
      ['绘图', '绘图', '.docs-workspace__excalidraw .excalidraw'],
      ['绘图', '绘图_1', '.docs-workspace__excalidraw .excalidraw'],
      ['Markdown文档', '文档_1', '.md-editor'],
    ]) {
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
    }, todoId)).toBe('d:文档_1.md');
  } finally {
    await app.close();
  }
});
