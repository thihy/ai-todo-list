import { test, expect } from '@playwright/test';
import { launchApp } from './helpers';

test.use({ actionTimeout: 8000 });

test('groups organize tasks and content without appearing in the floating task window', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await win.evaluate(() => window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') }));
    await win.locator('.task-list__header').getByRole('button', { name: '新建任务', exact: true }).click();
    const composer = win.locator('.composer');
    await expect(composer.getByRole('tab', { name: 'AI 创建' })).toBeVisible();
    await expect(composer.getByLabel('任务标题')).toBeVisible();
    const addGroup = win.getByRole('button', { name: '新增分组', exact: true });
    expect((await addGroup.boundingBox())!.width).toBeLessThanOrEqual(36);
    await addGroup.click();
    await expect(composer.getByRole('heading', { name: '新增分组', exact: true })).toBeVisible();
    await expect(composer.getByRole('combobox')).toHaveCount(0);
    await expect(composer.getByRole('tablist')).toHaveCount(0);
    await expect(composer.getByLabel('状态', { exact: true })).toHaveCount(0);
    await expect(composer.getByLabel('优先级', { exact: true })).toHaveCount(0);
    await expect(composer.getByLabel('截止日期', { exact: true })).toHaveCount(0);
    await composer.getByLabel('分组名称').fill('发布资料');
    await composer.getByLabel('标签', { exact: true }).fill('手册');
    await composer.getByRole('button', { name: '创建分组', exact: true }).click();

    const row = (title: string) => win.locator('.task-row').filter({
      has: win.locator('.task-row__title').getByText(title, { exact: true }),
    });
    const root = row('发布资料');
    const detail = win.locator('.editor-pane');
    await expect(root.getByRole('img', { name: '分组', exact: true })).toBeVisible();
    await expect(root.locator('.status-select, .task-row__prio')).toHaveCount(0);
    await expect(detail.locator('.status-select, .editor-pane__progress-row')).toHaveCount(0);
    await expect(detail.getByRole('img', { name: '分组', exact: true }).locator('svg')).toBeVisible();
    await expect(detail.getByRole('tab', { name: '概览', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(detail.getByText('#手册', { exact: true })).toBeVisible();

    const groupId = await win.evaluate(async () => {
      const groups = await window.todoList.todo.list({});
      const group = groups.ok && groups.data.find(todo => todo.title === '发布资料' && todo.kind === 'group');
      if (!group) throw Error('Group was not persisted');
      const link = await window.todoList.link.add({ todoId: group.id, title: '本地参考链接', url: 'file:///C:/local-reference.txt' });
      const attachment = await window.todoList.inbox.attachBlob({ todoId: group.id, filename: '分组资料', mime: 'text/plain', dataUrl: 'data:text/plain;base64,dGVzdA==' });
      if (!link.ok || !attachment.ok) throw Error('Could not add group content');
      return group.id;
    });
    await expect(detail.getByText('本地参考链接', { exact: true })).toBeVisible();
    await expect(detail.getByText('分组资料.bin', { exact: true })).toBeVisible();
    await detail.getByRole('button', { name: '新增文档', exact: true }).click();
    await detail.getByRole('button', { name: 'Markdown文档', exact: true }).click();
    await expect(detail.locator('[role="tab"][title="文档"]')).toHaveAttribute('aria-selected', 'true');

    await win.getByRole('button', { name: '紧凑', exact: true }).click();
    await root.hover();
    await expect(root.getByRole('button', { name: '添加子任务', exact: true })).toBeVisible();
    await expect(root.getByRole('button', { name: '删除任务', exact: true })).toBeVisible();
    await root.getByRole('button', { name: '新增子分组', exact: true }).click();
    await expect(win.getByLabel('子项类型', { exact: true })).toHaveCount(0);
    const groupInput = win.getByPlaceholder(/添加子分组/);
    await groupInput.fill('子分组');
    await win.getByRole('button', { name: '保存子分组', exact: true }).click();
    await expect(row('子分组')).toBeVisible();
    await expect(row('子分组')).toHaveClass(/is-active/);
    await groupInput.press('Escape');
    await row('子分组').hover();
    await row('子分组').getByRole('button', { name: '添加子任务', exact: true }).click();
    const taskInput = win.getByPlaceholder(/添加子任务/);
    await taskInput.fill('待办发布');
    await taskInput.press('Enter');
    await expect(row('待办发布').locator('.status-select')).toBeVisible();
    await taskInput.press('Escape');
    const trackedTask = row('待办发布');
    await trackedTask.hover();
    await expect(trackedTask.getByRole('button', { name: '新增子分组', exact: true })).toHaveCount(0);
    await expect(trackedTask.getByRole('button', { name: '添加子任务', exact: true })).toBeVisible();
    await expect(trackedTask.getByRole('button', { name: '今天要做的', exact: true })).toBeVisible();
    await expect(trackedTask.getByRole('button', { name: '删除任务', exact: true })).toBeVisible();
    const statusButton = trackedTask.locator('.task-row__status');
    await expect(statusButton.locator('svg rect')).toHaveCount(1);
    await expect(statusButton.locator('svg circle')).toHaveCount(0);
    await statusButton.click();
    await expect(win.getByRole('option').filter({ has: win.locator('svg rect') })).toHaveCount(5);
    await win.getByRole('option', { name: '未完成', exact: true }).click();
    const plan = trackedTask.getByRole('button', { name: '今天要做的', exact: true });
    await expect(plan.locator('svg rect')).toHaveCount(1);
    await plan.click();
    const planned = trackedTask.getByRole('button', { name: '今天不做了', exact: true });
    await expect(planned).toHaveAttribute('aria-pressed', 'true');
    await expect(planned.locator('svg rect')).toHaveCount(2);
    await planned.click();
    await win.getByRole('button', { name: '卡片', exact: true }).click();
    await expect(root.getByRole('button', { name: '新增子分组', exact: true })).toBeVisible();
    await expect(trackedTask.getByRole('button', { name: '新增子分组', exact: true })).toHaveCount(0);

    const state = await win.evaluate(async id => {
      const groups = await window.todoList.todo.list({ parentId: id });
      if (!groups.ok || !groups.data[0]) throw Error('Missing child group');
      const nested = await window.todoList.todo.list({ parentId: groups.data[0].id });
      const stats = await window.todoList.todo.stats();
      return { groups, nested, stats };
    }, groupId);
    expect(state.groups).toMatchObject({ ok: true, data: [{ title: '子分组', kind: 'group' }] });
    expect(state.nested).toMatchObject({ ok: true, data: [{ title: '待办发布', status: 'next' }] });
    expect(state.stats).toMatchObject({ ok: true, data: { total: 1 } });
    await expect(win.locator('.task-list__view-count')).toHaveText('1');

    await win.reload();
    await expect(root.getByRole('img', { name: '分组', exact: true })).toBeVisible();
    await expect(row('待办发布')).toBeVisible();
    await win.evaluate(() => window.todoList.app.compactConfigure({ enabled: true }));
    await expect.poll(() => app.windows().some(page => page.url().endsWith('#/compact'))).toBe(true);
    const floating = app.windows().find(page => page.url().endsWith('#/compact'))!;
    await expect(floating.locator('.compact-view__title')).toHaveText(['待办发布']);
  } finally {
    await app.close();
  }
});
