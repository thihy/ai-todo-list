import { test, expect } from '@playwright/test';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { launchApp } from './helpers';
import { APP_LINK_PRESETS } from '../../packages/desktop/app/shared/app-links';

test('chooses a Windows application icon without requiring a protocol', async () => {
  test.setTimeout(60000);
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await win.locator('.task-list__add-btn').waitFor();
    await win.evaluate(() => { location.hash = '/settings'; });
    const settings = win.getByRole('dialog', { name: '设置', exact: true });
    await settings.getByRole('button', { name: '链接', exact: true }).click();
    await settings.getByRole('button', { name: '新增应用', exact: true }).click();
    await settings.getByRole('menuitem', { name: '手动创建' }).click();
    const editor = win.getByRole('dialog', { name: '创建应用', exact: true });
    await editor.getByLabel('应用名称 *').fill('保留的应用名称');
    await editor.getByRole('button', { name: '更换图标', exact: true }).click();
    await editor.getByRole('button', { name: '从本机应用选择' }).click();
    const picker = win.getByRole('dialog', { name: '选择本机应用', exact: true });
    const search = picker.getByRole('textbox', { name: '搜索已安装的应用' });
    await expect.poll(() => picker.locator('img.app-link-native-icon').count()).toBeGreaterThan(1);
    await picker.screenshot({ path: test.info().outputPath('installed-applications-with-icons.png') });
    await search.fill('no-app-matches-this-zzzz');
    await expect(picker.getByText('没有匹配的应用')).toBeVisible();
    await search.fill('Microsoft Edge');
    const edge = picker.getByRole('button', { name: 'Microsoft Edge', exact: true });
    await expect(edge.locator('img.app-link-native-icon')).toBeVisible();
    await edge.click();
    await picker.screenshot({ path: test.info().outputPath('installed-applications.png') });
    await picker.getByRole('button', { name: '使用此图标', exact: true }).click();
    await expect(picker).not.toBeVisible();
    await expect(editor.locator('img.app-link-native-icon')).toBeVisible();
    await expect(editor.getByLabel('应用名称 *')).toHaveValue('保留的应用名称');
    await expect(editor.getByLabel('协议标识 *')).toHaveValue('');
    await editor.screenshot({ path: test.info().outputPath('application-icon-applied.png') });
    const calculatorIcon = await win.evaluate(async () => {
      const list = await window.todoList.appLink.listInstalledApplications();
      if (!list.ok) throw Error(list.message);
      const calculator = list.data.find(({ id }) => id.startsWith('Microsoft.WindowsCalculator_'));
      if (!calculator) return null;
      return window.todoList.appLink.extractIcon({ source: 'installed', id: calculator.id });
    });
    if (calculatorIcon) expect(calculatorIcon.ok, JSON.stringify(calculatorIcon)).toBe(true);
  } finally {
    await app.close();
  }
});

test('extracts a real executable icon, persists it and lets users add/remove pins through explicit actions', async () => {
  test.setTimeout(60000);
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await win.locator('.task-list__add-btn').waitFor();
    const todoId = await win.evaluate(async (preset) => {
      const saved = await window.todoList.appLink.save(preset);
      if (!saved.ok) throw Error(saved.message);
      const todo = await window.todoList.todo.create({ title: '本机图标与固定入口验证' });
      if (!todo.ok) throw Error(todo.message);
      location.hash = '/settings';
      return todo.data.id;
    }, APP_LINK_PRESETS[0]!);
    await app.evaluate(
      ({ dialog }, file) => {
        dialog.showOpenDialog = (async () => ({
          canceled: false,
          filePaths: [file],
        })) as typeof dialog.showOpenDialog;
      },
      join(process.cwd(), 'node_modules', 'electron', 'dist', 'electron.exe'),
    );
    const settings = win.getByRole('dialog', { name: '设置', exact: true });
    await settings.getByRole('button', { name: '链接', exact: true }).click();
    await settings.getByText('管理应用与模板', { exact: true }).click();
    await settings.getByRole('button', { name: '编辑应用', exact: true }).click();
    const editor = win.getByRole('dialog', { name: '编辑应用', exact: true });
    await editor.getByRole('button', { name: '更换图标', exact: true }).click();
    await expect(editor.getByRole('button', { name: '选择图标 AI 助手', exact: true })).toBeVisible();
    await expect(editor.getByRole('button', { name: '选择图标 pencil', exact: true })).toHaveCount(0);
    await editor.screenshot({ path: test.info().outputPath('application-category-icons.png') });
    expect(
      await editor
        .locator('.al-icon-picker')
        .evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true);
    await editor.getByRole('button', { name: '选择程序文件提取' }).click();
    const image = editor.locator('img.app-link-native-icon').first();
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBe(64);
    await editor.screenshot({ path: test.info().outputPath('native-program-icon.png') });
    await editor.getByRole('button', { name: '保存应用', exact: true }).click();
    const stored = await win.evaluate(async () => {
      const result = await window.todoList.appLink.list();
      if (!result.ok) throw Error(result.message);
      return result.data[0]!;
    });
    expect(stored.icon).toMatch(/^data:image\/png;base64,/);
    // Native handler extraction uses an installed Windows protocol, without launching it.
    const native = await win.evaluate(() =>
      window.todoList.appLink.extractIcon({ source: 'application', scheme: 'microsoft-edge' }),
    );
    expect(native.ok, JSON.stringify(native)).toBe(true);
    if (native.ok) expect(native.data?.icon).toMatch(/^data:image\/png;base64,/);
    const workbuddyInstalled = await app.evaluate(({ app }) => app.getApplicationNameForProtocol('workbuddy://'));
    if (workbuddyInstalled === 'WorkBuddy') {
      const actual = await win.evaluate(() => window.todoList.appLink.extractIcon({ source: 'application', scheme: 'workbuddy' }));
      expect(actual.ok).toBe(true);
      if (actual.ok && actual.data) writeFileSync(test.info().outputPath('workbuddy-native.png'), Buffer.from(actual.data.icon.split(',')[1]!, 'base64'));
    }
    await settings.getByRole('button', { name: '编辑应用', exact: true }).click();
    await app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = (async () => ({
        canceled: true,
        filePaths: [],
      })) as typeof dialog.showOpenDialog;
    });
    await editor.getByRole('button', { name: '更换图标', exact: true }).click();
    await editor.getByRole('button', { name: '选择程序文件提取' }).click();
    await expect(editor.getByRole('button', { name: '保存应用', exact: true })).toBeEnabled();
    await expect(editor.locator('img.app-link-native-icon').first()).toHaveAttribute(
      'src',
      stored.icon,
    );
    await editor.getByRole('button', { name: '更换图标', exact: true }).click();
    await editor.getByRole('button', { name: '取消', exact: true }).click();
    await settings.getByRole('button', { name: '关闭', exact: true }).click();
    await win.evaluate((id) => {
      location.hash = '/todo/' + id;
    }, todoId);
    await win.getByRole('button', { name: '添加链接', exact: true }).click();
    const add = win.getByRole('dialog', { name: '添加链接', exact: true });
    await add.getByRole('tab', { name: '应用链接' }).click();
    await expect(add.locator('.app-all img.app-link-native-icon')).toHaveAttribute(
      'src',
      stored.icon,
    );
    await add.getByRole('button', { name: '管理固定应用', exact: true }).click();
    const pins = win.getByRole('dialog', { name: '固定应用', exact: true });
    await pins.getByRole('button', { name: '固定 Obsidian', exact: true }).click();
    await expect(
      pins.getByRole('button', { name: '取消固定 Obsidian', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    await pins.screenshot({ path: test.info().outputPath('pin-application-picker.png') });
    await pins.getByRole('button', { name: '完成', exact: true }).click();
    await expect(
      add.locator('.app-shortcuts').getByRole('button', { name: 'Obsidian', exact: true }),
    ).toBeVisible();
    await add.getByRole('button', { name: '管理固定应用', exact: true }).click();
    await pins.getByRole('button', { name: '取消固定 Obsidian', exact: true }).click();
    await pins.getByRole('button', { name: '完成', exact: true }).click();
    await expect(add.getByRole('button', { name: '管理固定应用', exact: true })).toBeVisible();
    expect((await win.evaluate(() => window.todoList.appLink.list())).ok).toBe(true);
  } finally {
    await app.close();
  }
});
