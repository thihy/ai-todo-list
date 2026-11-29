import { expect, test } from '@playwright/test';
import { launchApp } from './helpers';

test('opening a newly created child keeps the selected row and detail on the same task', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await win.evaluate(() => window.todoList.settings.set({
      lastPlanGuideDate: new Date().toLocaleDateString('sv-SE'),
    }));
    await win.getByRole('button', { name: '新增分组', exact: true }).click();
    await win.getByPlaceholder('输入分组名称').fill('回归目录');
    await win.getByRole('button', { name: '创建分组', exact: true }).click();
    const row = (title: string) => win.locator('.task-row[role="button"]')
      .filter({ has: win.getByText(title, { exact: true }) });
    const group = row('回归目录');
    const detail = win.locator('.task-detail');
    await expect(detail.getByRole('heading', { name: '回归目录' })).toBeVisible();
    const groupId = await win.evaluate(() => location.hash.split('/').at(-1));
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
