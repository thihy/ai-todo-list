import { test, expect } from '@playwright/test';
import { launchApp } from './helpers';

/**
 * 自动归档设置 —— 真实 UI 冒烟。
 *
 * 2.0.1 起自动归档按分钟配置，默认 60 分钟，0 表示不归档。
 * 这里验证：设置项默认 60、单位是「分钟」、能改成任意分钟数、
 * 0 能关掉，且真的落到配置里。
 */
test('auto-archive is configured in minutes, defaults to 60, and 0 disables it', async () => {
  const handle = await launchApp({ compactWindow: { enabled: false } });
  try {
    await handle.win.evaluate(() => window.todoList.settings.set({ archiveAfterMinutes: 60 }));
    const guide = handle.win.getByRole('dialog', { name: '今日待办', exact: true });
    if (await guide.isVisible()) await guide.getByRole('button', { name: '关闭', exact: true }).click();

    await handle.win.evaluate(() => { location.hash = '/settings'; });
    const dialog = handle.win.getByRole('dialog', { name: '设置', exact: true });
    await expect(dialog).toBeVisible({ timeout: 10000 });

    // 「自动归档」在「数据」分类下。
    await dialog.getByRole('button', { name: '数据与备份', exact: true }).click();

    const field = dialog.locator('.field', { hasText: '自动归档' }).first();
    await expect(field).toBeVisible({ timeout: 10000 });

    const input = field.locator('input[type=number]');
    await expect(field.getByLabel('归档位置')).toHaveValue('当前任务目录');

    // 默认 60 分钟。
    const policy = field.getByLabel('归档策略');
    await expect(policy).toHaveValue('60');
    await policy.selectOption('129600');
    await expect(policy).toHaveValue('129600');
    await expect(input).toHaveCount(0);
    await policy.selectOption('custom');
    await expect(input).toHaveValue('129600');
    await expect(field).toContainText('分钟');

    // 能改成任意分钟数。
    await input.fill('5');
    await expect(input).toHaveValue('5');

    // 写进配置的是分钟值。
    const saved = await handle.win.evaluate(async () => {
      const result = await window.todoList.settings.get();
      if (!result.ok) throw Error(result.message);
      return result.data.archiveAfterMinutes;
    });
    expect(saved).toBe(5);

    // 0 = 不归档。
    await input.fill('0');
    await expect(policy).toHaveValue('off');
    const savedZero = await handle.win.evaluate(async () => {
      const result = await window.todoList.settings.get();
      if (!result.ok) throw Error(result.message);
      return result.data.archiveAfterMinutes;
    });
    expect(savedZero).toBe(0);
    const toggle = field.getByRole('switch', { name: '启用自动归档' });
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();
    await policy.selectOption('129600');
    await expect(policy).toHaveValue('129600');
    await toggle.click();
    await expect(policy).toHaveValue('off');
    await toggle.click();
    await expect(policy).toHaveValue('129600');
  } finally {
    await handle.app.close();
  }
});
