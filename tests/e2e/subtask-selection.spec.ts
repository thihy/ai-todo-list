import { expect, test } from '@playwright/test';
import { launchApp } from './helpers';

test('opening a newly created child keeps the selected row and detail on the same task', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    const groupId = await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const group = await window.todoList.todo.create({ title: '回归目录', kind: 'group' });
      if (!group.ok) throw Error(group.message);
      location.hash = '/todo/' + group.data.id;
      return group.data.id;
    });
    const row = (title: string) => win.locator('.task-row[role="button"]')
      .filter({ has: win.getByText(title, { exact: true }) });
    const group = row('回归目录');
    const detail = win.locator('.task-detail');
    await expect(detail.getByRole('heading', { name: '回归目录' })).toBeVisible();
    await group.hover();
    await group.getByRole('button', { name: '添加子任务', exact: true }).click();
    const input = win.getByPlaceholder('添加子任务…（回车创建，Esc 取消）');
    for (const title of ['子任务一', '子任务二']) {
      await input.fill(title);
      await input.press('Enter');
      await expect(row(title)).toHaveClass(/\bis-active\b/);
      await expect(detail.getByRole('heading', { name: title, exact: true })).toBeVisible();
      await expect(input).toBeFocused();
      await expect(input).toHaveValue('');
    }
    await detail.getByRole('heading', { name: '子任务二', exact: true }).dblclick();
    const title = detail.getByRole('textbox', { name: 'TODO 标题' });
    await title.fill('已修改子任务二');
    await title.press('Enter');
    await expect(row('已修改子任务二')).toHaveClass(/\bis-active\b/);
    const children = await win.evaluate(async parentId => {
      const result = await window.todoList.todo.list({});
      if (!result.ok) throw Error(result.message);
      return result.data.filter(todo => todo.parentId === parentId).map(todo => todo.title).sort();
    }, groupId);
    expect(children).toEqual(['子任务一', '已修改子任务二'].sort());
    await expect(group).toBeVisible();
  } finally {
    await app.close();
  }
});
