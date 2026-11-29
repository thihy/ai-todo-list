import { expect, test } from '@playwright/test';
import { launchApp } from './helpers';

test('adapter-backed shell preserves routes and keyboard entry points', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await win.locator('.task-list__add-btn').waitFor();

    await win.keyboard.press(process.platform === 'darwin' ? 'Meta+K' : 'Control+K');
    const palette = win.getByRole('dialog', { name: '命令面板', exact: true });
    await expect(palette).toBeVisible();
    await win.keyboard.press('Escape');
    await expect(palette).not.toBeVisible();

    await win.evaluate(() => { location.hash = '/stats'; });
    await expect(win.getByText('总 TODO', { exact: true })).toBeVisible();
    await expect.poll(() => win.evaluate(() => location.hash)).toBe('#/stats');

    await win.evaluate(() => { location.hash = '/settings'; });
    const settings = win.getByRole('dialog', { name: '设置', exact: true });
    await expect(settings).toBeVisible();
    await expect(settings.getByRole('button', { name: '模型', exact: true }))
      .toHaveAttribute('aria-current', 'true');
    await win.keyboard.press('Escape');
    await expect(settings).not.toBeVisible();
    await expect.poll(() => win.evaluate(() => location.hash)).toBe('#/');
  } finally {
    await app.close();
  }
});
