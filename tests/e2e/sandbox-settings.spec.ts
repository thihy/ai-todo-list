import { expect, test } from '@playwright/test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchApp, openAiPane } from './helpers';

test('directory pickers reject an ambiguous selection before using any returned path', async () => {
  const { app, win, dataDir } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await app.evaluate(({ dialog }, paths) => {
      dialog.showOpenDialog = async (ownerOrOptions, options) => {
        const properties = (options ?? ownerOrOptions as Electron.OpenDialogOptions).properties;
        if (!properties?.includes('openDirectory') || properties.includes('multiSelections')) {
          throw new Error('Expected a single-directory dialog');
        }
        return { canceled: false, filePaths: paths };
      };
    }, [join(dataDir, 'folder'), join(dataDir, 'folder', 'child')]);
    const results = await win.evaluate(async () => {
      const { settings, app, skill } = window.todoList;
      return [
        await settings.pickSandboxDirectories(),
        await settings.chooseDataDir(),
        await app.backupChooseDest(),
        await skill.install(),
      ];
    });
    for (const result of results) expect(result).toMatchObject({ ok: false, message: '请一次选择一个目录。' });
  } finally {
    await app.close();
  }
});

test('security settings persist sandbox directories and diagnose saved policy', async () => {
  test.skip(process.platform !== 'win32');
  test.setTimeout(60_000);
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  const writable = await mkdtemp(join(tmpdir(), 'todo-sandbox-grant-'));
  const child = join(writable, 'child');
  const missing = join(tmpdir(), `missing-${Date.now()}`);
  try {
    await mkdir(child);
    await openAiPane(win);
    await expect(win.getByRole('button', { name: '新建对话', exact: true })).toBeEnabled();
    await win.evaluate(path => window.todoList.settings.set({ sandboxWriteDirs: [path] }), missing);
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async (ownerOrOptions, options) => {
        const properties = (options ?? ownerOrOptions as Electron.OpenDialogOptions).properties;
        if (properties?.length !== 1 || properties[0] !== 'openDirectory') {
          throw new Error('Sandbox directory picker must allow exactly one directory');
        }
        return { canceled: false, filePaths: [path] };
      };
    }, writable);
    const settings = win.getByRole('dialog', { name: '设置', exact: true });
    const openSecurity = async () => {
      await win.evaluate(() => { location.hash = '/settings'; });
      await settings.getByRole('button', { name: '沙箱', exact: true }).click();
      await settings.getByLabel('管理沙箱可读写目录').click();
    };
    await openSecurity();
    await expect(settings.getByLabel('工作区外的文件读取', { exact: true })).toHaveCount(0);
    await expect(settings.getByLabel('只读目录白名单', { exact: true })).toHaveCount(0);
    await settings.getByRole('button', { name: '选择沙箱可读写目录', exact: true }).click();
    await expect(settings.getByRole('list', { name: '沙箱可读写目录', exact: true })).toContainText(writable);
    await expect(settings.getByRole('list', { name: '沙箱可读写目录', exact: true })).toContainText(missing);
    await expect(settings.getByRole('list', { name: '沙箱可读写目录', exact: true }).getByRole('listitem')).toHaveCount(2);
    await expect(settings.getByRole('list', { name: '沙箱可读写目录', exact: true })).not.toContainText(child);
    const network = settings.getByLabel('沙箱网络策略', { exact: true });
    await expect(network).toHaveValue('offline');
    await network.selectOption('outbound');
    await settings.getByRole('button', { name: '保存沙箱策略', exact: true }).click();
    await expect(settings.getByRole('status')).toContainText('策略已保存');
    await win.reload();
    await openSecurity();
    await expect(settings.getByRole('list', { name: '沙箱可读写目录', exact: true })).toContainText(writable);
    await expect(settings.getByRole('list', { name: '沙箱可读写目录', exact: true })).toContainText(missing);
    await expect(network).toHaveValue('outbound');
    await settings.getByRole('button', { name: '检查沙箱', exact: true }).click();
    const report = settings.getByRole('region', { name: '沙箱检查结果' });
    await expect(report.getByText('MXC 沙箱测试命令已成功运行')).toBeVisible({ timeout: 15_000 });
    await expect(report.getByText('目录不存在', { exact: false })).toContainText(missing);
    await settings.getByRole('button', { name: `移除 ${writable}`, exact: true }).click();
    await settings.getByRole('button', { name: `移除 ${missing}`, exact: true }).click();
    await expect(settings.getByRole('list', { name: '沙箱可读写目录', exact: true })).toHaveCount(0);
  } finally {
    await app.close();
    await rm(writable, { recursive: true, force: true });
  }
});
