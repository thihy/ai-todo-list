import { test, expect } from '@playwright/test';
import { launchApp, openAiPane, createConversation } from './helpers';

test('real Markdown response is readable in the light theme', async () => {
  test.skip(!process.env.TODO_E2E_REAL_AI_CONFIG, 'Requires explicitly configured local provider');
  test.setTimeout(180000);
  const handle = await launchApp({ aiConfigPath: process.env.TODO_E2E_REAL_AI_CONFIG, compactWindow: { enabled: false } });
  try {
    await createConversation(handle.win, 'Markdown样式验证');
    await openAiPane(handle.win);
    await handle.win.getByRole('textbox', { name: '向 AI 提问' }).fill('不要调用工具。请用 Markdown 输出：一个“样式验证”二级标题，一个两行三列表格，一个 TypeScript 代码块（const ok = true），一个两项列表。不要解释。');
    await handle.win.getByRole('textbox', { name: '向 AI 提问' }).press('Enter');
    const log = handle.win.getByRole('log');
    await expect(log.locator('table')).toBeVisible({ timeout: 90000 });
    await expect(log.locator('pre').first()).toBeVisible();
    await expect(log).not.toContainText('<think>');
    await handle.win.screenshot({ path: test.info().outputPath('assistant-light.png') });
  } finally { await handle.app.close(); }
});
