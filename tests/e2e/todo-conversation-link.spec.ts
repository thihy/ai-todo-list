import { expect, test } from '@playwright/test';
import { launchApp, openAiPane } from './helpers';

test('task selection follows stable conversation IDs only while linked', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      for (const title of ['联动任务 A', '联动任务 B']) {
        const result = await window.todoList.todo.create({ title });
        if (!result.ok) throw new Error(result.message);
      }
    });
    await openAiPane(win);
    const toggle = win.getByRole('button', { name: '自动联动待办' });
    const title = win.locator('.aipane__conv-title');
    const pick = (name: string) => win.locator('.task-row__title').getByText(name, { exact: true }).click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(toggle).toHaveAttribute('title', '待办联动已关闭');
    const link = toggle.locator('svg');
    await expect(link).toHaveAttribute('width', '16');
    const closedLink = await link.innerHTML();
    await pick('联动任务 A');
    await toggle.click();
    await expect(title).toHaveText('联动任务 A');
    await expect(toggle).toHaveAttribute('title', '待办联动已开启，当前正在跟随');
    expect(await link.innerHTML()).toBe(closedLink);
    const firstId = await win.evaluate(async () => {
      const listed = await window.todoList.conversation.list({});
      if (!listed.ok) throw new Error(listed.message);
      const id = listed.data.conversations.find(row => row.title === '联动任务 A')!.id;
      await window.todoList.conversation.rename(id, 'A 的原始会话');
      return id;
    });
    await win.getByRole('button', { name: '新建对话', exact: true }).click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle).toHaveAttribute('title', '待办联动已开启，当前未跟随');
    await expect(link).toHaveAttribute('width', '16');
    expect(await link.innerHTML()).not.toBe(closedLink);
    await pick('联动任务 B');
    await expect(title).toHaveText('联动任务 B');
    await expect(toggle).toHaveAttribute('title', '待办联动已开启，当前正在跟随');
    await pick('联动任务 A');
    await expect(title).toHaveText('A 的原始会话');
    await win.reload();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(title).toHaveText('A 的原始会话');
    await toggle.click();
    await pick('联动任务 B');
    await expect(title).toHaveText('A 的原始会话');
    const linked = await win.evaluate(async () => {
      const listed = await window.todoList.conversation.list({});
      if (!listed.ok) throw new Error(listed.message);
      return listed.data.conversations.filter(row => ['A 的原始会话', '联动任务 B'].includes(row.title)).map(row => row.id);
    });
    expect(linked).toHaveLength(2);
    expect(linked).toContain(firstId);
  } finally {
    await app.close();
  }
});
