import { expect, test } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { launchApp } from './helpers';
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };

test('installs, removes and reinstalls the Office release ZIP without restarting', async () => {
  test.skip(!process.env.TODO_E2E_DOCUMENT_PLUGINS, 'Requires the thin release build and local plugin payloads');
  const { app, win, dataDir } = await launchApp({ compactWindow: { enabled: false } });
  const action = (action: 'status' | 'install' | 'remove') =>
    win.evaluate(request => window.todoList.app.documentPlugins(request), { action, id: 'office' as const });
  try {
    const archive = resolve('dist', `ai-todo-list-plugin-office-${version}.zip`);
    const installed = resolve(dirname(dataDir), 'document-plugins', 'office');
    expect(existsSync(archive)).toBe(true);
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, archive);
    expect(await action('status')).toMatchObject({ ok: true, data: { editors: { office: false } } });
    expect(await action('install')).toMatchObject({ ok: true, data: { editors: { office: true } } });
    for (const page of ['office-word.html', 'office-sheets.html', 'office-slides.html']) {
      expect(existsSync(resolve(installed, page))).toBe(true);
    }
    expect(await action('remove')).toMatchObject({ ok: true, data: { editors: { office: false } } });
    expect(existsSync(installed)).toBe(false);
    expect(await action('install')).toMatchObject({ ok: true, data: { editors: { office: true } } });
  } finally {
    await app.close();
  }
});

test('loads independently installed editors and preserves documents on removal', async () => {
  test.skip(!process.env.TODO_E2E_DOCUMENT_PLUGINS, 'Requires the thin release build and local plugin payloads');
  test.setTimeout(90_000);
  const { app, win, dataDir } = await launchApp({ compactWindow: { enabled: false } });
  const action = (action: 'status' | 'install' | 'remove', id?: 'drawing' | 'mindmap') =>
    win.evaluate(request => window.todoList.app.documentPlugins(request), { action, id });
  try {
    expect(await action('status')).toMatchObject({ ok: true, data: { managed: true, drawing: false, mindmap: false } });
    await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const task = await window.todoList.todo.create({ title: '插件测试任务' });
      if (!task.ok) throw new Error(task.message);
      location.hash = '/todo/' + task.data.id;
    });
    const add = win.getByRole('button', { name: '新增文档', exact: true });
    await add.click();
    await expect(win.getByRole('button', { name: '绘图', exact: true })).toBeDisabled();
    await expect(win.getByRole('button', { name: '思维导图', exact: true })).toBeDisabled();
    await win.getByRole('button', { name: 'Markdown文档', exact: true }).click();
    await expect(win.getByRole('tab', { name: /文档/ })).toBeVisible();

    for (const [id, label, canvas] of [
      ['mindmap', '思维导图', '[aria-label="思维导图画布"]'],
      ['drawing', '绘图', '.docs-workspace__excalidraw .excalidraw'],
    ] as const) {
      const archive = resolve('dist', `ai-todo-list-plugin-${id}-${version}.zip`);
      expect(existsSync(archive)).toBe(true);
      await app.evaluate(({ dialog }, archive) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [archive] });
      }, archive);
      await add.click();
      await win.getByRole('button', { name: '安装' + label + '插件', exact: true }).click();
      await win.getByRole('button', { name: label, exact: true }).click();
      await expect(win.locator(canvas)).toBeVisible();
      const tab = win.getByRole('tab', { name: new RegExp(label) });
      await expect(tab).toBeVisible();
      await win.locator('.docs-workspace__editor').getByRole('button', { name: '版本历史' }).click();
      const versions = win.locator('.document-versions-dialog');
      await versions.getByRole('button', { name: '创建版本', exact: true }).click();
      await versions.getByLabel('版本描述').fill('插件版本预览');
      await versions.getByRole('button', { name: '创建版本', exact: true }).click();
      const preview = versions.locator('.document-versions-canvases');
      await expect(id === 'drawing' ? preview.locator('.excalidraw') : preview.getByText('思维导图', { exact: true })).toBeVisible();
      await versions.getByRole('button', { name: '关闭' }).click();
      await add.click();
      win.once('dialog', dialog => dialog.accept());
      await win.getByRole('button', { name: '卸载' + label + '插件', exact: true }).click();
      await expect(tab).toBeVisible();
      await expect(win.locator(canvas)).toHaveCount(0);
      expect(existsSync(resolve(dirname(dataDir), 'document-plugins', id))).toBe(false);
      await win.locator('.docs-workspace__editor').getByRole('button', { name: '安装' + label + '插件' }).click();
      await expect(win.locator(canvas)).toBeVisible();
    }
  } finally {
    await app.close();
  }
});
