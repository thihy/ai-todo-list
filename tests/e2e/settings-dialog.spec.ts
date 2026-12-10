import { expect, test } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createOfficeTemplate } from '../../packages/desktop/app/main/files/office-templates';
import { launchApp } from './helpers';
import { APP_LINK_PRESETS } from '../../packages/desktop/app/shared/app-links';

test('settings drafts persist on save and reset on cancel', async () => {
  test.setTimeout(120_000);
  const { app, win, userDataDir, dataDir } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await expect.poll(() => win.evaluate(async () => {
      const result = await window.todoList.settings.get();
      return result.ok ? result.data.dataDir : undefined;
    })).toBe(dataDir);
    await win.evaluate(async () => {
      await window.todoList.settings.set({
        lastPlanGuideDate: new Date().toLocaleDateString('sv-SE'),
        dailyPlanReminderEnabled: true,
      });
    });
    const guide = win.getByRole('dialog', { name: '今日待办', exact: true });
    if (await guide.isVisible()) await guide.getByRole('button', { name: '关闭', exact: true }).click();
    await win.evaluate(() => { location.hash = '/settings'; });
    const dialog = win.getByRole('dialog', { name: '设置', exact: true });
    const surface = dialog.locator('.settings-dialog');
    await dialog.getByRole('button', { name: '通用', exact: true }).click();
    const enterAction = dialog.getByLabel('AI 消息快捷键');
    await enterAction.selectOption('steer');
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    await expect(enterAction).toHaveValue('queue');
    await surface.screenshot({ path: test.info().outputPath('general.png') });

    await dialog.getByRole('button', { name: '提醒', exact: true }).click();
    const enabled = dialog.getByRole('switch', { name: '启用每日提醒' });
    await expect(enabled).toBeChecked();
    await surface.screenshot({ path: test.info().outputPath('reminder.png') });
    await enabled.click({ timeout: 5000 });
    await expect(enabled).not.toBeChecked();
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await expect.poll(() => win.evaluate(async () => {
      const result = await window.todoList.settings.get();
      return result.ok && result.data.dailyPlanReminderEnabled;
    })).toBe(false);

    await dialog.getByRole('button', { name: '关于', exact: true }).click();
    await expect(dialog.getByText('产品名称')).toBeVisible();
    await surface.screenshot({ path: test.info().outputPath('about.png') });
    await dialog.getByText('用量统计', { exact: true }).click();
    await expect(dialog.getByText(/本月累计/)).toBeVisible();

    for (const [page, screenshot] of [
      ['链接', 'links'], ['插件管理', 'plugins'], ['PPT 模板', 'ppt-template'],
      ['模型', 'model'], ['系统提示词', 'system-prompt'], ['技能', 'skills'], ['文件访问', 'file-access'],
      ['外部访问', 'external-access'], ['沙箱', 'sandbox'], ['数据与备份', 'data'], ['标签', 'tags'],
    ]) {
      if (page === '技能') {
        const directories = [join(userDataDir, 'AI', 'skills'), join(userDataDir, 'my-skills')];
        await Promise.all(directories.map(path => mkdir(path, { recursive: true })));
        const configured = await win.evaluate(skillDirs => window.todoList.settings.set({ skillDirs }), directories);
        expect(configured.ok).toBe(true);
      }
      if (page === '链接') {
        const result = await win.evaluate(preset => window.todoList.appLink.save(preset), APP_LINK_PRESETS[0]!);
        expect(result.ok).toBe(true);
      }
      if (page === '模型') {
        const configured = await win.evaluate(() => window.todoList.settings.set({
          provider: 'custom',
          customProviderId: 'visual-fixture',
          customProviders: [{ id: 'visual-fixture', name: '工作网关', protocol: 'openai',
            baseUrl: 'https://api.example.com/v1', model: 'gpt-4o', apiKey: 'fixture-key-for-visual-test' }],
        }));
        expect(configured.ok).toBe(true);
      }
      await dialog.getByRole('button', { name: page, exact: true }).click();
      await expect(dialog.getByRole('button', { name: page, exact: true }))
        .toHaveAttribute('aria-current', 'page');
      await expect(dialog.locator('.settings-dialog__page-heading h3')).toHaveText(page === 'PPT 模板' ? 'PowerPoint 模板' : page);
      if (page === '文件访问') {
        const directory = join(userDataDir, '测试授权目录');
        await mkdir(directory);
        const response = await win.evaluate(path => window.todoList.settings.set({ sandboxWriteDirs: [path] }), directory);
        expect(response.ok).toBe(true);
        const row = dialog.getByRole('row').filter({ hasText: directory });
        const scope = row.getByRole('combobox', { name: `${directory} 的访问范围` });
        await expect(scope).toHaveValue('write');
        await surface.screenshot({ path: test.info().outputPath('file-access.png') });
        await scope.selectOption('read');
        await expect(row).toHaveCount(0);
        continue;
      }
      if (page === '外部访问') {
        const rotation = await win.evaluate(async () => (await window.todoList.app.sdkBridgeRotateToken()).ok);
        expect(rotation).toBe(true);
        const token = dialog.getByRole('textbox', { name: 'Capability 令牌' });
        await expect(token).toHaveValue(/^•+$/);
        await dialog.getByRole('button', { name: '显示令牌' }).click();
        await expect(dialog.getByRole('button', { name: '隐藏令牌' })).toBeVisible();
        await dialog.getByRole('button', { name: '隐藏令牌' }).click();
        await expect(token).toHaveValue(/^•+$/);
        await expect(dialog.getByRole('button', { name: '复制', exact: true })).toBeEnabled();
      }
      if (page === '链接') {
        const name = dialog.getByRole('textbox', { name: '应用名称', exact: true });
        await expect(name).toHaveValue(APP_LINK_PRESETS[0]!.name);
        await name.fill('测试应用');
        await dialog.getByRole('button', { name: '保存', exact: true }).click();
        await expect(dialog.locator('.link-settings__app.is-active')).toContainText('测试应用');
      }
      if (page === '标签') {
        const tagName = `设置验收-${crypto.randomUUID().slice(0, 8)}`;
        await dialog.getByRole('button', { name: /新建标签/ }).click();
        await dialog.getByRole('textbox', { name: '标签名称', exact: true }).fill(tagName);
        await dialog.getByRole('button', { name: '创建', exact: true }).click();
        await expect(dialog.locator('.settings-tags__row').filter({ hasText: tagName })).toContainText('#6366F1');
        await expect(dialog.getByRole('textbox', { name: '标签名称', exact: true })).toHaveCount(0);
        const personal = await win.evaluate(async () => {
          const tags = await window.todoList.tag.list();
          if (!tags.ok) return false;
          const result = tags.data.some(tag => tag.name === '个人')
            ? await window.todoList.tag.recolor('个人', '#10b981')
            : await window.todoList.tag.create('个人', '#10b981');
          return result.ok;
        });
        expect(personal).toBe(true);
        await expect(dialog.locator('.settings-tags__row').filter({ hasText: '个人' })).toContainText('#10B981');
        const filters = dialog.getByText('搜索与清理', { exact: true });
        await filters.click();
        const search = dialog.getByRole('textbox', { name: '搜索标签名称' });
        await search.fill('个人');
        await expect(dialog.locator('.settings-tags__row')).toHaveCount(1);
        await search.clear();
        await filters.click();
        const createdTag = dialog.locator('.settings-tags__row').filter({ hasText: tagName });
        await createdTag.getByRole('button', { name: '重命名', exact: true }).click();
        const renameInput = dialog.locator('.settings-tags__row input.settings-tags__name');
        await renameInput.fill('工作');
        await renameInput.press('Enter');
        await expect(dialog.locator('.settings-tags__row').filter({ hasText: '工作' })).toContainText('#6366F1');
      }
      if (page === '技能') {
        await expect(dialog.getByLabel('额外技能目录')).toHaveValue(
          [join(userDataDir, 'AI', 'skills'), join(userDataDir, 'my-skills')].join('\n'),
        );
      }
      if (page === '模型') {
        await expect(dialog.getByPlaceholder('实例名称')).toHaveValue('工作网关');
        const advanced = dialog.getByText('高级模型设置', { exact: true });
        await expect(advanced).toBeVisible();
        await advanced.click();
        await expect(dialog.getByPlaceholder('TodoList', { exact: true })).toBeVisible();
        await advanced.click();
      }
      if (page === '系统提示词') {
        const prompt = dialog.getByRole('textbox', { name: 'Pi Agent 系统提示词' });
        await expect(prompt).toHaveValue(/你是 todo-list/);
        const defaults = await win.evaluate(async () => {
          const result = await window.todoList.settings.get();
          return result.ok ? result.data.systemPromptDefault : '';
        });
        expect(defaults).toContain('你是 todo-list');
        await prompt.fill('你是自定义 Pi Agent。保持技能和 Shell 策略不变。');
        await dialog.getByRole('button', { name: '保存', exact: true }).click();
        await expect.poll(() => win.evaluate(async () => {
          const result = await window.todoList.settings.get();
          return result.ok ? result.data.systemPrompt : undefined;
        })).toBe('你是自定义 Pi Agent。保持技能和 Shell 策略不变。');
        await dialog.getByRole('button', { name: '恢复内置', exact: true }).click();
        await expect.poll(() => win.evaluate(async () => {
          const result = await window.todoList.settings.get();
          return result.ok ? result.data.systemPrompt : undefined;
        })).toBe('');
        await expect(prompt).toHaveValue(/你是 todo-list/);
      }
      if (page === 'PPT 模板') {
        const template = join(userDataDir, '示例模板.pptx');
        await writeFile(template, await createOfficeTemplate('pptx'));
        await app.evaluate(({ dialog }, path) => {
          dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
        }, template);
        await dialog.getByRole('button', { name: /选择模板/ }).click();
        await expect(dialog.getByLabel('当前 PowerPoint 模板')).toHaveValue(template);
        await surface.screenshot({ path: test.info().outputPath(`${screenshot}.png`) });
        await dialog.getByRole('button', { name: '移除 PowerPoint 模板' }).click();
        await expect(dialog.getByLabel('当前 PowerPoint 模板')).toHaveValue('');
        continue;
      }
      await surface.screenshot({ path: test.info().outputPath(`${screenshot}.png`) });
    }
  } finally {
    await app.close();
  }
});
