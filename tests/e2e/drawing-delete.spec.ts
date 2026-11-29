import { test, expect } from '@playwright/test';
import { installDocumentPlugin, launchApp } from './helpers';

test('confirmed drawing deletion removes the file and tab immediately', async () => {
  test.setTimeout(90000);
  const handle = await launchApp({ compactWindow: { enabled: false } });
  try {
    await installDocumentPlugin(handle.app, handle.win, 'drawing');
    const todoId = await handle.win.evaluate(async () => {
      const todo = await window.todoList.todo.create({ title: '删除绘图回归' });
      if (!todo.ok) throw Error(todo.message);
      const drawing = await window.todoList.drawing.save(todo.data.id, { elements: [], appState: {} }, undefined, '待删除画布');
      if (!drawing.ok) throw Error(drawing.message);
      location.hash = '/todo/' + todo.data.id;
      window.confirm = () => true;
      return todo.data.id;
    });
    const tab = handle.win.getByRole('tab', { name: /待删除画布/ });
    await expect(tab).toBeVisible();
    const guide = handle.win.getByRole('dialog', { name: '今日待办', exact: true });
    if (await guide.isVisible()) await guide.getByRole('button', { name: '关闭', exact: true }).click();
    await tab.getByRole('button', { name: '删除', exact: true }).click();
    await expect(tab).toHaveCount(0);
    await handle.win.getByRole('button', { name: '重新扫描目录', exact: true }).click();
    await expect(tab).toHaveCount(0);
    const drawingId = await handle.win.evaluate(async todoId => {
      const saved = await window.todoList.drawing.save(todoId, { elements: [], appState: {} }, undefined, '列表刷新回归');
      if (!saved.ok) throw Error(saved.message);
      location.hash = `/todo/${todoId}/drawing/${saved.data.id}`;
      return saved.data.id;
    }, todoId);
    const drawingButton = handle.win.getByRole('tab', { name: /列表刷新回归/ });
    await expect(drawingButton).toBeVisible();
    await handle.win.evaluate(async id => {
      const result = await window.todoList.drawing.delete(id);
      if (!result.ok) throw Error(result.message);
    }, drawingId);
    await expect(drawingButton).toHaveCount(0);
  } finally { await handle.app.close(); }
});
