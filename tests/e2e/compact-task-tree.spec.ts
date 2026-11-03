import { test, expect, type Page } from '@playwright/test';
import { launchApp } from './helpers';

const row = (page: Page, title: string) => page.locator('.task-row').filter({ has: page.locator('.task-row__title').getByText(title, { exact: true }) });
async function setup() {
  const h = await launchApp({ compactWindow: { enabled: false } });
  try {
  const ids = await h.win.evaluate(async () => {
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    await window.todoList.settings.set({ lastPlanGuideDate: day });
    const create = async (title: string, parentId?: string) => {
      const result = await window.todoList.todo.create({ title, parentId });
      if (!result.ok) throw Error(result.message); return result.data.id;
    };
    const parent = await create('已有分支');
    const branch = await create('子级分支', parent);
    await create('孙任务', branch);
    await create('子级叶子', parent);
    const leaf = await create('待添加的叶子');
    return { parent, leaf };
  });
  await h.win.reload();
  const guide = h.win.getByRole('dialog', { name: '今日待办', exact: true });
  if (await guide.isVisible()) await guide.getByRole('button', { name: '关闭', exact: true }).click();
  await h.win.getByRole('button', { name: '紧凑', exact: true }).click();
  for (const title of ['已有分支', '子级分支']) {
    const expand = row(h.win, title).getByRole('button', { name: '展开子任务', exact: true });
    if (await expand.count()) await expand.click();
  }
  return { ...h, ids };
  } catch (error) { await h.app.close(); throw error; }
}

test('compact subtask action stays inside the row and creates real children with continuous input', async () => {
  const h = await setup();
  try {
    const leaf = row(h.win, '待添加的叶子');
    await leaf.hover();
    const add = leaf.getByRole('button', { name: '添加子任务', exact: true });
    const bounds = await leaf.boundingBox(), action = await add.boundingBox();
    expect(action!.x + action!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width + 1);
    const originalIconX = (await leaf.locator('.task-row__status').boundingBox())!.x;
    await add.click();
    const input = h.win.getByPlaceholder('添加子任务…（回车创建，Esc 取消）');
    await expect(input).toBeFocused();
    for (const title of ['紧凑子任务一', '紧凑子任务二']) {
      await input.fill(title); await input.press('Enter');
      await expect(row(h.win, title)).toBeVisible();
      await expect(input).toHaveValue(''); await expect(input).toBeFocused();
    }
    const stored = await h.win.evaluate(() => window.todoList.todo.list({}));
    if (!stored.ok) throw Error(stored.message);
    expect(stored.data.filter(task => task.title.startsWith('紧凑子任务')).map(task => task.parentId)).toEqual([h.ids.leaf, h.ids.leaf]);
    expect((await leaf.locator('.task-row__status').boundingBox())!.x).toBeCloseTo(originalIconX, 0);
    await input.press('Escape'); await expect(input).toHaveCount(0);
    await leaf.locator('.task-row__status').click();
    await h.win.getByRole('option', { name: '进行中', exact: true }).click();
    await expect(leaf.locator('.task-row__status')).toHaveClass(/is-doing/);
    await h.win.locator('.task-list').screenshot({ path: test.info().outputPath('compact-subtasks.png') });
    await h.win.getByRole('button', { name: '卡片', exact: true }).click();
    await expect(row(h.win, '紧凑子任务一')).toBeVisible();
    await expect(leaf.getByRole('button', { name: '添加子任务', exact: true })).toBeVisible();
    await h.win.reload();
    await expect(row(h.win, '紧凑子任务二')).toBeVisible();
  } finally { await h.app.close(); }
});

test('compact leaves and branches align status columns without moving on hover or selection', async () => {
  const h = await setup();
  try {
    const x = async (title: string) => (await row(h.win, title).locator('.task-row__status').boundingBox())!.x;
    expect(await x('已有分支')).toBeCloseTo(await x('待添加的叶子'), 0);
    expect(await x('子级分支')).toBeCloseTo(await x('子级叶子'), 0);
    const original = await x('待添加的叶子');
    await row(h.win, '待添加的叶子').hover();
    expect(await x('待添加的叶子')).toBeCloseTo(original, 0);
    await row(h.win, '待添加的叶子').locator('.task-row__title').click();
    expect(await x('待添加的叶子')).toBeCloseTo(original, 0);
  } finally { await h.app.close(); }
});
