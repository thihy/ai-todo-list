import { test, expect } from '@playwright/test';
import { launchApp } from './helpers';

/**
 * 删除任务后的撤销 toast —— 真实 UI 冒烟。
 *
 * 契约（见 tests/unit/delete-toast-ttl.spec.tsx）：
 *   - 消息只有任务标题，没有「已移至回收站」之类的冗余前缀
 *   - 消息只占一行，超出部分省略
 *   - 带一个可见的倒计时，告诉用户还剩多久能撤销
 *   - 撤销按钮可用，点它任务回到列表
 */
test('deleting a task shows a one-line title toast with a countdown and an undo action', async () => {
  const handle = await launchApp();
  try {
    const title = '一条很长的任务标题用来验证 toast 单行省略行为';
    await handle.win.evaluate(async (t) => {
      const r = await window.todoList.todo.create({ title: t, status: 'next', priority: 'low' });
      if (!r.ok) throw Error(r.message);
    }, title);

    await handle.win.reload();
    await handle.win.waitForLoadState('domcontentloaded');

    // 按 aria-label 精确点到这条任务的删除按钮。
    const titleButton = handle.win.getByRole('button', { name: new RegExp(title.slice(0, 12)) });
    await expect(titleButton.first()).toBeVisible({ timeout: 30000 });
    await titleButton.first().hover();

    const deleteButton = handle.win.getByRole('button', { name: '删除任务', exact: true }).first();
    await expect(deleteButton).toBeVisible({ timeout: 5000 });
    await deleteButton.click();

    const toast = handle.win.locator('.toast').first();
    await expect(toast).toBeVisible({ timeout: 5000 });

    // 消息就是标题本身，没有冗余前缀。
    const msg = toast.locator('.toast__msg');
    await expect(msg).toHaveText(title);

    // 只占一行：toast 高度不应超过单行文字太多。
    const box = await msg.boundingBox();
    expect(box).not.toBeNull();
    const lineHeight = await msg.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight) || 20);
    expect(box!.height).toBeLessThanOrEqual(lineHeight * 1.6);

    // 倒计时可见，且会往下走。
    const countdown = toast.locator('.toast__countdown');
    await expect(countdown).toBeVisible();
    const first = await countdown.textContent();
    await expect(countdown).not.toHaveText(first ?? '', { timeout: 3000 });

    // 撤销按钮可用。
    await expect(toast.locator('.toast__action')).toHaveText('撤销');

    // 点撤销 → 任务回到列表。
    await toast.locator('.toast__action').click();
    await expect(handle.win.getByRole('button', { name: new RegExp(title.slice(0, 12)) }).first()).toBeVisible({ timeout: 5000 });
  } finally {
    await handle.app.close();
  }
});
