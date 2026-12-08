import { test, expect } from '@playwright/test';
import { launchApp } from './helpers';
import { APP_LINK_PRESETS } from '../../packages/desktop/app/shared/app-links';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const visuals =
  process.env.APP_LINK_VISUAL_DIR ?? join(process.cwd(), 'artifacts', 'app-links-visuals');
test('application configuration, phone grid, parameter drafts and stable instances work in the real app', async () => {
  test.setTimeout(120000);
  mkdirSync(visuals, { recursive: true });
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await win.locator('.task-list__add-btn').waitFor();
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => !w.webContents.getURL().includes('#/compact'))!
        .setContentSize(1600, 1000),
    );
    const taskId = await win.evaluate(async () => {
      await window.todoList.settings.set({
        lastPlanGuideDate: new Date().toLocaleDateString('sv-SE'),
      });
      const task = await window.todoList.todo.create({ title: '应用链接 UX 验收' });
      if (!task.ok) throw Error(task.message);
      location.hash = '/settings';
      return task.data.id;
    });
    const settings = win.getByRole('dialog', { name: '设置', exact: true });
    await settings.getByRole('button', { name: '链接', exact: true }).click();
    await expect(settings.getByText('把常用应用链接到任务')).toBeVisible();
    await settings.getByRole('button', { name: '新增应用', exact: true }).click();
    await settings.getByRole('menuitem', { name: '从模板创建' }).click();
    const presets = win.getByRole('dialog', { name: '从模板创建应用', exact: true });
    await expect(presets.getByRole('button', { name: /Obsidian/ })).toBeVisible();
    await presets.screenshot({ path: join(visuals, '01-preset-selection.png') });
    await presets.getByRole('button', { name: '预览并创建' }).click();
    const create = win.getByRole('dialog', { name: '创建应用', exact: true });
    await create.locator('.al-application-templates summary').click();
    await create.screenshot({ path: join(visuals, '02-application-editor.png') });
    await create.getByRole('button', { name: '创建并配置', exact: true }).click();
    await expect(create).not.toBeVisible();
    await expect(settings.locator('.link-settings__template')).toHaveCount(3);
    const applicationId = await win.evaluate(async () => {
      const res = await window.todoList.appLink.list();
      if (!res.ok) throw Error(res.message);
      return res.data[0]!.id;
    });
    await win.evaluate(async (preset) => {
      const response = await window.todoList.appLink.save(preset);
      if (!response.ok) throw Error(response.message);
    }, APP_LINK_PRESETS[1]!);
    await settings.screenshot({ path: join(visuals, '03-settings-links.png') });
    await settings.getByText('管理应用与模板', { exact: true }).click();
    await settings.getByRole('button', { name: '编辑模板 打开笔记', exact: true }).click();
    const editor = win.getByRole('dialog', { name: '编辑链接模板', exact: true });
    await editor.getByLabel('更换模板图标').click();
    await editor.getByLabel('Emoji', { exact: true }).fill('📊');
    await editor.getByRole('button', { name: '使用 Emoji' }).click();
    await expect(editor.getByLabel('更换模板图标')).toContainText('📊');
    await editor.getByLabel('更换模板图标').click();
    await expect(editor.getByLabel('模板内容 *')).toHaveValue('open?vault={vault}&file={file}');
    await editor.getByRole('button', { name: '约束 · 仓库名称', exact: true }).click();
    const constraints = win.getByRole('dialog', { name: '参数约束 · 仓库名称', exact: true });
    await constraints.getByRole('textbox', { name: 'Pattern', exact: true }).fill('^.{2,}$');
    await constraints.screenshot({ path: join(visuals, '04b-parameter-constraints.png') });
    await constraints.getByRole('button', { name: '完成', exact: true }).click();
    await editor.getByText('实时预览与测试', { exact: true }).click();
    await editor.getByLabel('仓库名称', { exact: true }).fill('产品设计');
    await editor.getByLabel('笔记路径', { exact: true }).fill('规范/交互');
    await editor.screenshot({ path: join(visuals, '04-template-editor.png') });
    await editor.getByLabel('模板名称 *').fill('');
    await editor.getByRole('button', { name: '保存模板' }).click();
    await expect(editor.getByRole('alert')).toBeVisible();
    await editor.getByLabel('模板名称 *').fill('打开笔记');
    await editor.getByRole('button', { name: '保存模板' }).click();
    await expect(editor).not.toBeVisible();
    await settings.getByRole('button', { name: '关闭', exact: true }).click();
    await win.evaluate((id) => {
      location.hash = '/todo/' + id;
    }, taskId);
    await win.getByRole('button', { name: '添加链接', exact: true }).click();
    const add = win.getByRole('dialog', { name: '添加链接', exact: true });
    await add.getByRole('tab', { name: '应用链接' }).click();
    await expect(add.locator('.app-all .app-icon-grid__choose')).toHaveCount(2);
    const gridButtons = add.locator('.app-all .app-icon-grid__choose');
    await gridButtons.nth(0).focus();
    await win.keyboard.press('ArrowRight');
    await expect(gridButtons.nth(1)).toBeFocused();
    await win.keyboard.press('ArrowLeft');
    await expect(gridButtons.nth(0)).toBeFocused();
    await add.getByRole('button', { name: '固定 Obsidian', exact: true }).click();
    await expect(
      add.locator('.app-shortcuts').getByRole('button', { name: 'Obsidian', exact: true }),
    ).toBeVisible();
    await add.screenshot({ path: join(visuals, '05-application-grid.png') });
    const geometry = await add.evaluate((dialog) => {
      const grid = dialog.querySelector('.app-all .app-icon-grid')!;
      const button = grid.querySelector('.app-icon-grid__choose')!;
      const icon = button.querySelector('.app-link-mark')!.getBoundingClientRect();
      const label = button.querySelector('span:last-child')!.getBoundingClientRect();
      return {
        width: dialog.getBoundingClientRect().width,
        height: dialog.getBoundingClientRect().height,
        cols: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
        iconWidth: icon.width,
        centered: Math.abs(icon.x + icon.width / 2 - label.x - label.width / 2),
      };
    });
    expect(geometry.width).toBeCloseTo(492, 2);
    expect(geometry.height).toBeLessThan(500);
    expect(geometry.cols).toBe(4);
    expect(geometry.iconWidth).toBeCloseTo(52, 2);
    expect(geometry.centered).toBeLessThan(1);
    writeFileSync(join(visuals, 'geometry.json'), JSON.stringify(geometry, null, 2));
    await add.locator('.app-all').getByRole('button', { name: 'Obsidian', exact: true }).click();
    await add.getByRole('button', { name: '打开笔记', exact: true }).hover();
    await add.screenshot({ path: join(visuals, '06-template-selection.png') });
    await add.getByRole('button', { name: '打开笔记', exact: true }).click();
    await add.getByLabel('仓库名称 *').fill('团队 & 设计');
    await add.getByLabel('笔记路径 *').fill('规范/交互');
    await add.getByLabel('显示名称').fill('交互规范');
    await add.getByRole('button', { name: '返回', exact: true }).click();
    await add.getByRole('button', { name: '打开笔记', exact: true }).click();
    await expect(add.getByLabel('仓库名称 *')).toHaveValue('团队 & 设计');
    await add.screenshot({ path: join(visuals, '07-parameters.png') });
    await add.getByRole('button', { name: '保存连接', exact: true }).click();
    await expect(add).not.toBeVisible();
    const instance = win.locator('.app-instance');
    await expect(instance).toContainText('交互规范');
    const saved = await win.evaluate(async (id) => {
      const res = await window.todoList.link.list(id);
      if (!res.ok) throw Error(res.message);
      return res.data[0]!;
    }, taskId);
    expect(saved.url).toContain('%26');
    expect(saved.appLink?.template.version).toBe(2);
    expect(saved.appLink?.template.icon).toBe('📊');
    expect(saved.appLink?.template.parameters[0]?.pattern).toBe('^.{2,}$');
    await win.evaluate(async (id) => {
      const result = await window.todoList.appLink.remove(id);
      if (!result.ok) throw Error(result.message);
    }, applicationId);
    await instance.getByRole('button', { name: '连接操作 交互规范' }).click();
    await win.screenshot({ path: join(visuals, '08-instance-menu.png') });
    await win.getByRole('menuitem', { name: '编辑参数' }).click();
    const edit = win.getByRole('dialog', { name: '编辑应用链接' });
    await expect(edit.getByLabel('仓库名称 *')).toHaveValue('团队 & 设计');
    await edit.getByLabel('笔记路径 *').fill('规范/新版');
    await edit.screenshot({ path: join(visuals, '09-edit-instance.png') });
    await edit.getByRole('button', { name: '保存修改' }).click();
    await expect(edit).not.toBeVisible();
    await instance.getByRole('button', { name: '连接操作 交互规范' }).click();
    await win.getByRole('menuitem', { name: '编辑参数' }).click();
    win.once('dialog', (dialog) => dialog.accept());
    await edit.getByRole('button', { name: '更换模板', exact: true }).click();
    await edit
      .locator('.app-all')
      .getByRole('button', { name: 'Visual Studio Code', exact: true })
      .click();
    await edit.getByRole('button', { name: '打开文件', exact: true }).click();
    await edit.getByLabel('文件绝对路径 *').fill('D:/资料/交互.md');
    await edit.getByRole('button', { name: '保存修改' }).click();
    await expect(edit).not.toBeVisible();
    const replaced = await win.evaluate(async (id) => {
      const result = await window.todoList.link.list(id);
      if (!result.ok) throw Error(result.message);
      return result.data[0]!;
    }, taskId);
    expect(replaced.url).toMatch(/^vscode:\/\/file\//);
    expect(replaced.appLink?.app.name).toBe('Visual Studio Code');
    await win.getByRole('button', { name: '添加链接', exact: true }).click();
    await add.getByRole('tab', { name: '应用链接' }).click();
    await add.getByRole('button', { name: '搜索应用', exact: true }).click();
    await add.getByRole('textbox', { name: '搜索应用', exact: true }).fill('不存在的应用');
    await expect(add.getByText('没有找到匹配的应用')).toBeVisible();
    await add.screenshot({ path: join(visuals, '10-empty-search.png') });
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => !w.webContents.getURL().includes('#/compact'))!
        .setContentSize(800, 650),
    );
    await add.screenshot({ path: join(visuals, '11-narrow-grid.png') });
    expect(await add.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    const manual = add.getByRole('textbox', { name: '手工输入应用链接' });
    await manual.fill(replaced.url);
    await expect(add.locator('.app-all')).toBeVisible();
    await add.getByRole('button', { name: '识别', exact: true }).click();
    await expect(add.getByRole('status')).toContainText('Visual Studio Code · 打开文件');
    await expect(add.locator('.app-all')).toBeHidden();
    await add.screenshot({ path: join(visuals, '12-recognized-app-link.png') });
    await add.getByRole('button', { name: '返回应用列表' }).click();
    await expect(add.locator('.app-all')).toBeVisible();
    await expect(manual).toHaveValue(replaced.url);
    await manual.fill('obsidian://open?vault=Notes');
    await add.getByRole('button', { name: '识别', exact: true }).click();
    await expect(add.getByRole('status')).toContainText('未知应用');
    await expect(add.locator('.app-all')).toBeHidden();
    await add.getByRole('combobox', { name: '应用图标' }).selectOption('notes');
    await add.screenshot({ path: join(visuals, '13-unknown-app-link.png') });
    await add.getByLabel('显示名称').fill('直接打开笔记');
    await add.getByRole('button', { name: '保存', exact: true }).click();
    await expect(win.getByRole('button', { name: '直接打开笔记', exact: true })).toBeVisible();
    const manualLink = await win.evaluate(async (id) => {
      const response = await window.todoList.link.list(id);
      if (!response.ok) throw Error(response.message);
      return response.data.find((item) => item.title === '直接打开笔记');
    }, taskId);
    expect(manualLink?.directAppLink).toEqual({ name: '未知应用', icon: 'notes' });
  } finally {
    await app.close();
  }
});

test('discovery, portable import/export and application/template management remain usable on narrow windows', async () => {
  test.setTimeout(120000);
  mkdirSync(visuals, { recursive: true });
  const { app, win, dataDir } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await win.locator('.task-list__add-btn').waitFor();
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => !w.webContents.getURL().includes('#/compact'))!
        .setContentSize(1600, 1000),
    );
    const importedPath = join(dataDir, 'import.links.json');
    writeFileSync(
      importedPath,
      JSON.stringify({ format: 'ai-todo-links', version: 1, applications: [APP_LINK_PRESETS[0]] }),
    );
    const exportPath = join(dataDir, 'export.links.json');
    await app.evaluate(
      ({ dialog }, paths) => {
        dialog.showOpenDialog = (async () => ({
          canceled: false,
          filePaths: [paths.importedPath],
        })) as typeof dialog.showOpenDialog;
        dialog.showMessageBox = (async () => ({
          response: 1,
          checkboxChecked: false,
        })) as typeof dialog.showMessageBox;
        dialog.showSaveDialog = (async () => ({
          canceled: false,
          filePath: paths.exportPath,
        })) as typeof dialog.showSaveDialog;
      },
      { importedPath, exportPath },
    );
    await win.evaluate(() => {
      location.hash = '/settings';
    });
    const settings = win.getByRole('dialog', { name: '设置', exact: true });
    await settings.getByRole('button', { name: '链接', exact: true }).click();
    await settings.getByRole('button', { name: '从本地文件导入' }).click();
    await expect(settings.locator('.link-settings__template')).toHaveCount(3);
    await settings.getByText('管理应用与模板', { exact: true }).click();
    await settings.getByRole('button', { name: '导出配置' }).click();
    await expect
      .poll(async () => {
        const { existsSync } = await import('node:fs');
        return existsSync(exportPath);
      })
      .toBe(true);
    await settings.getByRole('button', { name: '复制模板 打开笔记' }).click();
    const editor = win.getByRole('dialog', { name: '编辑链接模板', exact: true });
    await expect(editor.getByLabel('模板名称 *')).toHaveValue('打开笔记（副本）');
    await editor.getByRole('button', { name: '保存模板' }).click();
    await expect(settings.locator('.link-settings__template')).toHaveCount(4);
    await settings.getByRole('button', { name: '停用模板 打开笔记（副本）' }).click();
    await expect(settings.getByRole('button', { name: '启用模板 打开笔记（副本）' })).toBeVisible();
    await settings.getByRole('button', { name: '编辑应用', exact: true }).click();
    const identity = win.getByRole('dialog', { name: '编辑应用', exact: true });
    await identity.getByLabel('应用名称 *').fill('Obsidian 本机');
    await identity.getByRole('button', { name: '保存应用' }).click();
    await expect(settings.locator('.link-settings__identity h2')).toHaveText('Obsidian 本机');
    await settings.getByRole('button', { name: '自动发现', exact: true }).click();
    await expect(settings.locator('.link-discovery')).toBeVisible({ timeout: 30000 });
    await settings.screenshot({ path: join(visuals, '12-local-discovery.png') });
    await settings.getByRole('button', { name: '收起发现结果' }).click();
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => !w.webContents.getURL().includes('#/compact'))!
        .setContentSize(1000, 720),
    );
    await settings.screenshot({ path: join(visuals, '13-narrow-settings.png') });
    expect(
      await settings.locator('.link-settings').evaluate((e) => e.scrollWidth <= e.clientWidth),
    ).toBe(true);
    await expect(settings.getByRole('button', { name: '删除应用', exact: true })).toBeInViewport();
  } finally {
    await app.close();
  }
});
