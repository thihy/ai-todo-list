import { expect, test } from '@playwright/test';
import { launchApp } from './helpers';

for (const fileName of ['progress.md', '说明.md']) {
  test(fileName + ' records version entries in the document and compares two versions', async () => {
    const { app, win } = await launchApp({ compactWindow: { enabled: false } });
    try {
      const todoId = await win.evaluate(async fileName => {
        await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
        const task = await window.todoList.todo.create({ title: '版本测试' });
        if (!task.ok) throw Error(task.message);
        if (fileName !== 'progress.md') {
          const document = await window.todoList.document.create({ todoId: task.data.id, title: '说明' });
          if (!document.ok) throw Error(document.message);
        }
        location.hash = '/todo/' + task.data.id;
        return task.data.id;
      }, fileName);
      await win.getByRole('tab', { name: fileName === 'progress.md' ? '进展' : /说明/ }).click();
      const body = win.getByRole('textbox', { name: 'Markdown 正文', exact: true });
      for (const [description, content] of [['初稿说明', '# 初稿\n第一阶段'], ['定稿说明', '# 定稿\n第一阶段\n第二阶段']]) {
        await body.fill(content!);
        await win.getByRole('button', { name: '版本历史', exact: true }).click();
        const dialog = win.getByRole('dialog', { name: / · 版本$/ });
        await dialog.getByRole('button', { name: '创建版本', exact: true }).click();
        // 版本号自动累加，用户只填描述。
        await dialog.getByLabel('版本描述').fill(description!);
        await dialog.getByRole('button', { name: '创建版本', exact: true }).click();
        await expect(dialog.getByText(description!, { exact: true })).toBeVisible();
        await dialog.getByRole('button', { name: '关闭版本' }).click();
      }
      const result = await win.evaluate(({ todoId, fileName }) => window.todoList.document.versionList({ todoId, fileName }), { todoId, fileName });
      expect(result.ok && result.data.length).toBe(2);
      expect(result.ok && result.data.map(version => version.version)).toEqual([2, 1]);
      await win.getByRole('button', { name: '版本历史', exact: true }).click();
      const dialog = win.getByRole('dialog', { name: / · 版本$/ });
      await dialog.getByRole('checkbox', { name: '选择版本 v1' }).check();
      await dialog.getByRole('checkbox', { name: '选择版本 v2' }).check();
      await dialog.getByRole('button', { name: '对比所选版本' }).click();
      await expect(dialog.locator('.document-versions-diff > div')).toHaveCount(2);
      await expect(dialog.locator('.is-removed').filter({ hasText: '# 初稿' })).toBeVisible();
      await expect(dialog.locator('.is-added').filter({ hasText: '第二阶段' })).toBeVisible();
      await dialog.screenshot({ path: test.info().outputPath('comparison.png') });
    } finally { await app.close(); }
  });
}

test('drawing versions share the export action row and open two read-only canvases', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '绘图版本测试' });
      if (!task.ok) throw Error(task.message);
      await window.todoList.drawing.save(task.data.id, { elements: [], appState: {} });
      location.hash = '/todo/' + task.data.id;
    });
    await win.getByRole('tab', { name: /绘图/ }).click();
    const actions = win.getByRole('toolbar', { name: '绘图操作' });
    await expect(actions.getByRole('button', { name: '标注模式' })).toBeEnabled();
    await expect(actions.getByRole('button', { name: '版本历史', exact: true })).toBeVisible();
    await expect(actions.getByRole('button', { name: '导出绘图 PNG' })).toBeVisible();
    await expect(win.locator('.drawing-mode-toolbar')).toHaveCount(0);
    await actions.getByRole('button', { name: '标注模式' }).scrollIntoViewIfNeeded();
    const canvas = win.locator('.excalidraw canvas').first();
    const before = await canvas.boundingBox();
    await actions.getByRole('button', { name: '标注模式' }).click();
    await expect(actions.getByRole('button', { name: '标注模式' })).toHaveAttribute('aria-pressed', 'true');
    expect(await canvas.boundingBox()).toEqual(before);
    await actions.getByRole('button', { name: '标注模式' }).click();
    await expect(actions.getByRole('button', { name: '标注模式' })).toHaveAttribute('aria-pressed', 'false');
    expect(await canvas.boundingBox()).toEqual(before);
    await actions.screenshot({ path: test.info().outputPath('drawing-toolbar.png') });
    for (const description of ['草图说明', '确认稿说明']) {
      await actions.getByRole('button', { name: '版本历史', exact: true }).click();
      const dialog = win.getByRole('dialog', { name: '绘图 · 版本' });
      await dialog.getByRole('button', { name: '创建版本', exact: true }).click();
      await dialog.getByLabel('版本描述').fill(description);
      await dialog.getByRole('button', { name: '创建版本', exact: true }).click();
      await expect(dialog.getByRole('checkbox', { name: '选择版本 v' + (description === '草图说明' ? 1 : 2) })).toBeVisible();
      await dialog.getByRole('button', { name: '关闭版本' }).click();
    }
    await actions.getByRole('button', { name: '版本历史', exact: true }).click();
    const dialog = win.getByRole('dialog', { name: '绘图 · 版本' });
    await dialog.getByRole('checkbox', { name: '选择版本 v1' }).check();
    await dialog.getByRole('checkbox', { name: '选择版本 v2' }).check();
    await dialog.getByRole('button', { name: '对比所选版本' }).click();
    await expect(dialog.locator('.document-version-canvas .excalidraw')).toHaveCount(2);
    await expect(dialog.getByRole('checkbox', { name: '同步视图' })).toBeChecked();
    await dialog.screenshot({ path: test.info().outputPath('drawing-comparison.png') });
  } finally { await app.close(); }
});
