import { test, expect } from '@playwright/test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchApp } from './helpers';

test('model capacity drafts validate and persist per custom instance and built-in model', async () => {
  const root = mkdtempSync(join(tmpdir(), 'model-token-editor-'));
  const config = join(root, 'config.json');
  writeFileSync(config, JSON.stringify({ provider: 'custom', customProviderId: 'large', customProviders: [
    { id: 'large', name: '大上下文模型', protocol: 'openai', baseUrl: 'http://127.0.0.1:9999/v1', apiKey: 'local-test', model: 'large' },
    { id: 'other', name: '其他模型', protocol: 'openai', baseUrl: 'http://127.0.0.1:9999/v1', apiKey: 'other-test', model: 'other', contextWindow: 256000, maxTokens: 16000 },
  ] }));
  const h = await launchApp({ aiConfigPath: config, compactWindow: { enabled: false } });
  try {
    const guide = h.win.getByRole('dialog', { name: '今日待办', exact: true });
    if (await guide.isVisible()) await guide.getByRole('button', { name: '关闭', exact: true }).click();
    const open = () => h.win.evaluate(() => { location.hash = '/settings'; });
    await open();
    const dialog = h.win.getByRole('dialog', { name: '设置', exact: true });
    const context = dialog.getByLabel('上下文上限（token）', { exact: true });
    const output = dialog.getByLabel('最大输出长度（token）', { exact: true });
    const save = dialog.getByRole('button', { name: '保存', exact: true });
    await expect(context).toHaveValue('128000');
    await context.fill('1000000'); await output.fill('1000000'); await save.click();
    await expect(dialog.getByRole('status')).toContainText('最大输出长度必须小于上下文上限');
    await expect(context).toHaveValue('1000000'); await expect(output).toHaveValue('1000000');
    await output.fill('32000'); await save.click(); await expect(save).toBeDisabled();
    await dialog.locator('.model-token-limits').evaluate(element => element.scrollIntoView({ block: 'center' }));
    await dialog.screenshot({ path: test.info().outputPath('model-token-settings.png') });
    await dialog.getByRole('button', { name: '关闭', exact: true }).click(); await open();
    await expect(context).toHaveValue('1000000'); await expect(output).toHaveValue('32000');
    const instances = dialog.getByLabel('选择当前生效的自定义实例');
    await instances.selectOption('other');
    await expect(context).toHaveValue('256000'); await expect(output).toHaveValue('16000');
    await instances.selectOption('large');
    await expect(context).toHaveValue('1000000');
    await dialog.locator('select').first().selectOption('ollama');
    await expect(context).toHaveValue('128000');
    await context.fill('512000'); await output.fill('64000');
    await dialog.getByRole('button', { name: '保存模型容量', exact: true }).click();
    await expect(dialog.getByRole('button', { name: '保存模型容量', exact: true })).toBeDisabled();
    await dialog.locator('select').first().selectOption('custom');
    await expect(context).toHaveValue('1000000');
    await dialog.locator('select').first().selectOption('ollama');
    await expect(context).toHaveValue('512000'); await expect(output).toHaveValue('64000');
    await h.win.reload(); await open();
    await expect(context).toHaveValue('512000'); await expect(output).toHaveValue('64000');
  } finally { await h.app.close(); rmSync(root, { recursive: true, force: true }); }
});
