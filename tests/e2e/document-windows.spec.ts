import { expect, test } from '@playwright/test';
import { launchApp } from './helpers';

test('opens one document in an independent AI-bound window', async () => {
  test.setTimeout(60_000);
  const handle = await launchApp();
  const { app, win } = handle;
  try {
    const fixture = await win.evaluate(async () => {
      await window.todoList.settings.set({
        lastPlanGuideDate: new Date().toLocaleDateString('sv-SE'),
      });
      const task = await window.todoList.todo.create({ title: '独立窗口任务' });
      if (!task.ok) throw new Error(task.message);
      const document = await window.todoList.document.create({
        todoId: task.data.id,
        title: '独立文档',
        kind: 'note_md',
      });
      if (!document.ok) throw new Error(document.message);
      const tabId = `d:${document.data.fileName}`;
      await window.todoList.todo.setSelectedDoc(task.data.id, tabId);
      location.hash = `/todo/${task.data.id}`;
      return { todoId: task.data.id, fileName: document.data.fileName, tabId };
    });

    await expect(win.getByRole('tab', { name: /独立文档/ })).toBeVisible();
    await win.getByRole('button', { name: '在独立窗口中打开', exact: true }).click();

    await expect.poll(
      () => app.windows().find(page => page.url().includes('#/document-window'))?.url(),
      { timeout: 15_000 },
    ).toContain('#/document-window');
    const detached = app.windows().find(page => page.url().includes('#/document-window'));
    if (!detached) throw new Error('detached document window missing');
    await detached.waitForLoadState('domcontentloaded');

    await expect(detached.locator('.docs-workspace--single')).toBeVisible();
    await expect(detached.locator('.docs-workspace__tabbar')).toHaveCount(0);
    await expect(detached.getByLabel('对话历史')).toBeHidden();
    await expect(detached.getByLabel('新建对话')).toBeHidden();
    await expect(detached.getByRole('button', { name: '自动化', exact: true })).toHaveCount(0);
    await expect(detached.getByRole('button', { name: '技能', exact: true })).toHaveCount(0);

    await expect(win.getByText('已在独立窗口打开', { exact: true })).toBeVisible();
    await expect(win.getByText('聚焦独立窗口', { exact: true })).toBeVisible();
    await expect(win.getByRole('tab', { name: /独立文档/ })).toBeVisible();

    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find(window => window.webContents.getURL().includes('#/document-window'))
        ?.close();
    });
    await expect.poll(
      () => app.windows().filter(page => page.url().includes('#/document-window')).length,
      { timeout: 15_000 },
    ).toBe(0);

    await expect(win.getByText('已在独立窗口打开', { exact: true })).toHaveCount(0);
    await expect(win.locator('.docs-workspace__tabbar')).toBeVisible();
    expect(fixture.fileName).toContain('.md');
    expect(fixture.tabId).toBe(`d:${fixture.fileName}`);
  } finally {
    await app.close().catch(() => undefined);
  }
});
