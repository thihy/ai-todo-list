import { expect, test } from '@playwright/test';
import { launchApp } from './helpers';

test('work stays unique across windows and times out without completing the task', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    const ids = await win.evaluate(async () => {
      const today = new Date().toLocaleDateString('sv-SE');
      await window.todoList.settings.set({ lastPlanGuideDate: today });
      const group = await window.todoList.todo.create({ kind: 'group', title: '项目交付' });
      if (!group.ok) throw Error(group.message);
      const first = await window.todoList.todo.create({ title: '确认上线窗口', parentId: group.data.id });
      const second = await window.todoList.todo.create({ title: '更新周报' });
      if (!first.ok || !second.ok) throw Error('未创建测试任务');
      location.hash = '/list/';
      await window.todoList.app.compactConfigure({ enabled: true });
      return { first: first.data.id, second: second.data.id, group: group.data.id };
    });
    await expect.poll(() => app.windows().find(page => page.url().endsWith('#/compact'))?.url()).toContain('#/compact');
    const compact = app.windows().find(page => page.url().endsWith('#/compact'))!;
    const list = win.getByRole('region', { name: '任务列表' });
    const pinned = list.getByRole('region', { name: '置顶任务' });
    const row = (section: string, title: string) =>
      list.locator(`section[aria-label="${section}"] .task-row`).filter({ hasText: title });
    await win.bringToFront();
    await row('全部任务', '确认上线窗口').getByRole('button', { name: '开始处理' }).click();
    await expect(pinned).toContainText('确认上线窗口');
    await expect(pinned.getByRole('button', { name: '暂停处理' }).locator('svg')).toHaveCount(1);
    await expect(row('今日任务', '确认上线窗口')).toBeVisible();
    await expect(row('全部任务', '确认上线窗口')).toBeVisible();
    await list.screenshot({ path: test.info().outputPath('pinned-task.png') });
    await expect(compact.locator('.compact-view__row').first()).toContainText('确认上线窗口');
    await compact.bringToFront();
    await compact.locator('.compact-view__row').filter({ hasText: '更新周报' }).getByRole('button', { name: '开始处理' }).click();
    await expect(pinned).toContainText('更新周报');
    await expect(row('今日任务', '更新周报')).toBeVisible();
    await expect(row('全部任务', '更新周报')).toBeVisible();
    const pinnedRows = pinned.locator('.task-work-pinned-row');
    await expect(pinnedRows.first()).toContainText('更新周报');
    await expect(pinnedRows.last().getByRole('button', { name: '继续处理' })).toBeVisible();
    await expect(compact.locator('.compact-view__row').nth(1)).toContainText('确认上线窗口');
    await expect(compact.locator('.compact-view__row.is-working')).toHaveCount(1);
    await win.bringToFront();
    await pinnedRows.first().getByRole('button', { name: '结束处理' }).click();
    await expect(pinnedRows).toHaveCount(1);
    await pinned.getByRole('button', { name: '继续处理' }).click();
    await expect(pinned).toContainText('确认上线窗口');
    const start = await win.evaluate(async id => {
      const r = await window.todoList.todo.get(id);
      return r.ok ? r.data?.workSession?.startedAt : null;
    }, ids.first);
    expect(start).toBeTruthy();
    await app.evaluate((_electron, at) => { Date.now = () => at; }, start! + 3600000);
    const getReminder = () => app.windows().find(page => page.url().endsWith('#/work-reminder'));
    await expect.poll(() => !!getReminder()).toBe(true);
    const reminder = getReminder()!;
    await expect(reminder.getByText('10 分钟内未确认将自动结束处理')).toBeVisible();
    await app.evaluate((_electron, at) => { Date.now = () => at; }, start! + 4200000);
    await expect.poll(() => reminder.isClosed()).toBe(true);
    await expect(pinned).toHaveCount(0);
    const task = await win.evaluate(id => window.todoList.todo.get(id), ids.first);
    expect(task.ok && task.data).toMatchObject({ status: 'doing', doneAt: null, parentId: ids.group });
    if (!task.ok || !task.data) throw Error('找不到任务');
    expect(task.data.plannedFor).toBeTruthy();
    expect(task.data.workEvents?.map(event => event.action)).toEqual(['start', 'pause', 'resume', 'timeout']);
    await win.evaluate(id => { location.hash = '/todo/' + id; }, ids.first);
    await expect(win.getByText('确认上线窗口 开始处理', { exact: true })).toBeVisible();
  } finally { await app.close(); }
});
