import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchApp } from './helpers';

const { version } = JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as {
  version: string;
};

test('the built app reports the release version and exposes the task calendar', async () => {
  const handle = await launchApp({ compactWindow: { enabled: false } });
  try {
    await handle.win.locator('.task-list__add-btn').waitFor();
    await handle.win.evaluate(async () => {
      const now = new Date();
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      await window.todoList.settings.set({ lastPlanGuideDate: today });
      const result = await window.todoList.todo.create({
        title: '日历发布冒烟',
        plannedFor: today,
      });
      if (!result.ok) throw Error(result.message);
    });

    expect(await handle.app.evaluate(({ app }) => app.getVersion())).toBe(version);

    await handle.win.reload();
    const guide = handle.win.getByRole('dialog', { name: '今日待办', exact: true });
    if (await guide.isVisible())
      await guide.getByRole('button', { name: '关闭', exact: true }).click();
    await handle.win.getByRole('button', { name: '日历', exact: true }).click();

    const calendar = handle.win.getByRole('region', { name: '任务日历' });
    await expect(calendar).toBeVisible();
    await expect(calendar.getByRole('heading', { name: '任务日历', level: 1 })).toBeVisible();
    await expect(
      calendar.locator('.task-calendar__chip').filter({ hasText: '日历发布冒烟' }),
    ).toBeVisible();
    await handle.win.screenshot({ path: test.info().outputPath('task-calendar.png') });
  } finally {
    await handle.app.close();
  }
});
