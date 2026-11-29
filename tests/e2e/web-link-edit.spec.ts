import { expect, test } from '@playwright/test';
import { launchApp } from './helpers';

test('opens clicked task and Markdown web links in the system browser', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await app.evaluate(({ shell }) => {
      const urls: string[] = [];
      Object.assign(globalThis, { openedTestWebLinks: urls });
      shell.openExternal = async url => { urls.push(url); };
    });
    await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '浏览器跳转验证' });
      if (!task.ok) throw Error(task.message);
      const todoId = task.data.id;
      const link = await window.todoList.link.add({ todoId, url: 'https://example.test/task?q=1#anchor', title: '任务网页' });
      if (!link.ok) throw Error(link.message);
      const written = await window.todoList.document.write(todoId, 'progress.md', '[文档网页](http://example.test/docs)');
      if (!written.ok) throw Error(written.message);
      location.hash = '/todo/' + todoId;
    });
    const opened = () => app.evaluate(() => Reflect.get(globalThis, 'openedTestWebLinks') as string[]);
    const taskLink = win.getByRole('link', { name: '任务网页' });
    await taskLink.evaluate(link => (link as HTMLAnchorElement).click());
    expect(await win.evaluate(() => window.open('https://example.test/script') === null)).toBe(true);
    expect(await opened()).toEqual([]);
    await taskLink.click();
    await expect.poll(opened).toEqual(['https://example.test/task?q=1#anchor']);
    await win.getByRole('tab', { name: /进展/ }).click();
    await win.getByRole('radio', { name: '预览', exact: true }).click();
    await win.getByRole('link', { name: '文档网页' }).press('Enter');
    await expect.poll(opened).toEqual(['https://example.test/task?q=1#anchor', 'http://example.test/docs']);
  } finally {
    await app.close();
  }
});

test('edits a web link in place and keeps its note inside the editor', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    const { todoId, linkId } = await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '网页链接编辑测试' });
      if (!task.ok) throw Error(task.message);
      const todoId = task.data.id;
      const link = await window.todoList.link.add({
        todoId, url: 'https://example.com/old', title: '旧标题', description: '原有备注',
      });
      if (!link.ok) throw Error(link.message);
      location.hash = '/todo/' + todoId;
      return { todoId, linkId: link.data.id };
    });
    const links = win.locator('.links-view');
    await expect(links.getByRole('link', { name: '旧标题' })).toBeVisible();
    await expect(links.getByText('原有备注', { exact: true })).toHaveCount(0);
    await links.getByRole('button', { name: '链接操作 旧标题' }).click();
    await win.getByRole('menuitem', { name: '编辑链接' }).click();
    const editor = win.getByRole('dialog', { name: '编辑网页链接' });
    await expect(editor.getByLabel('网页地址')).toHaveValue('https://example.com/old');
    await expect(editor.getByLabel('备注')).toHaveValue('原有备注');
    await editor.getByLabel('网页地址').fill('https://example.com/new');
    await editor.getByLabel('显示名称').fill('新标题');
    await editor.getByLabel('备注').fill('更新后的备注');
    await editor.getByRole('button', { name: '保存' }).click();
    await expect(editor).toBeHidden();
    await expect(links.getByRole('link', { name: '新标题' })).toHaveAttribute('href', 'https://example.com/new');
    await expect(links.getByText('更新后的备注', { exact: true })).toHaveCount(0);
    const saved = await win.evaluate(id => window.todoList.link.list(id), todoId);
    expect(saved).toMatchObject({ ok: true, data: [{ id: linkId, description: '更新后的备注' }] });
  } finally {
    await app.close();
  }
});
