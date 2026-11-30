import { expect, test } from '@playwright/test';
import { launchApp } from './helpers';

test('shows recent archives in the task tree with the usual row style and actions', async () => {
  test.setTimeout(60_000);
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    const timestamps = await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const parent = await window.todoList.todo.create({ title: '归档筛选测试分组', kind: 'group' });
      if (!parent.ok) throw Error(parent.message);
      const create = async (title: string, status: 'done' | 'cancelled', archivedDays?: number) => {
        const result = await window.todoList.todo.create({ title, status, parentId: parent.data.id });
        if (!result.ok) throw Error(result.message);
        if (archivedDays !== undefined) {
          const archived = await window.todoList.todo.update(result.data.id, {
            archivedAt: Date.now() - archivedDays * 86_400_000,
          });
          if (!archived.ok) throw Error(archived.message);
        }
        return status === 'done' ? result.data.todo.doneAt : result.data.todo.cancelledAt;
      };
      const done = await create('未归档的完成任务', 'done');
      const cancelled = await create('未归档的取消任务', 'cancelled');
      const recent = await create('近期归档的取消任务', 'cancelled', 2);
      await create('较早归档的完成任务', 'done', 14);
      location.hash = '/todo/' + parent.data.id;
      return { done, cancelled, recent };
    });
    await win.getByRole('button', { name: '紧凑视图', exact: true }).first().click();
    const row = (title: string) => win.locator('.task-row').filter({ has: win.getByText(title, { exact: true }) });
    const history = win.getByRole('button', { name: '显示已归档任务', exact: true });
    const recent = row('近期归档的取消任务');
    const older = row('较早归档的完成任务');
    const checkTime = async (title: string, timestamp: number | null | undefined) => {
      expect(timestamp).toBeTruthy();
      const time = row(title).locator('time');
      await expect(time).toHaveAttribute('datetime', new Date(timestamp!).toISOString());
      await expect(time).toHaveText('今天');
      await expect(time).toHaveAttribute('title', /\d{2}:\d{2}:\d{2}/);
    };

    await checkTime('未归档的完成任务', timestamps.done);
    await checkTime('未归档的取消任务', timestamps.cancelled);
    for (const title of ['未归档的完成任务', '未归档的取消任务']) {
      await row(title).hover();
      await expect(row(title).locator('.task-row__actions')).toHaveCount(0);
    }
    await expect(recent).toHaveCount(0);
    await expect(older).toHaveCount(0);

    await history.click();
    await win.getByRole('button', { name: '近 7 天内归档', exact: true }).click();
    await expect(history).toBeFocused();
    await expect(recent).toHaveClass(/is-cancelled/);
    await checkTime('近期归档的取消任务', timestamps.recent);
    await expect(older).toHaveCount(0);
    await expect(recent.locator('.task-row__title')).toHaveCSS('text-decoration-line', 'line-through');
    await expect(recent.locator('.task-row__actions')).toBeHidden();
    await recent.hover();
    await expect(recent.locator('.task-row__actions')).toHaveCount(0);

    await history.click();
    await win.getByRole('button', { name: '全部时间', exact: true }).click();
    await expect(older).toBeVisible();
    await history.click();
    await win.keyboard.press('Escape');
    await expect(history).toBeFocused();
    await expect(history).toHaveAttribute('aria-expanded', 'false');
    await history.click();
    await win.getByRole('button', { name: '不显示', exact: true }).click();
    await expect(recent).toHaveCount(0);
    await expect(older).toHaveCount(0);
  } finally {
    await app.close();
  }
});
