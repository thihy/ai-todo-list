import { test, expect, type Page } from '@playwright/test';
import { launchApp } from './helpers';

const row = (page: Page, title: string) => page.locator('.task-row').filter({ has: page.locator('.task-row__title').getByText(title, { exact: true }) });

test('directory styling distinguishes three levels from priority tasks in both list modes', async () => {
  const { app, win } = await launchApp({ compactWindow: { enabled: false } });
  try {
    await win.evaluate(async () => {
      await window.todoList.settings.set({ lastPlanGuideDate: new Date().toLocaleDateString('sv-SE') });
      const create = async (input: Parameters<typeof window.todoList.todo.create>[0]) => {
        const result = await window.todoList.todo.create(input);
        if (!result.ok) throw Error(result.message);
        return result.data.id;
      };
      const root = await create({ title: '项目交付', kind: 'group' });
      const nested = await create({ title: '验收准备', kind: 'group', parentId: root });
      const deep = await create({ title: '上线检查', kind: 'group', parentId: nested });
      await create({ title: '复核清单', priority: 'high', parentId: nested });
      await create({ title: '确认窗口', priority: 'very-high', parentId: deep });
      location.hash = '/all';
    });
    const groups = ['项目交付', '验收准备', '上线检查'].map(title => row(win, title));
    for (const group of groups) {
      await expect(group).toBeVisible();
      const expand = group.getByRole('button', { name: '展开子任务' });
      if (await expand.count()) await expand.click();
    }
    await win.getByRole('button', { name: '卡片视图', exact: true }).first().click();
    for (const group of groups) {
      await expect(group.locator('.task-row__title')).toHaveCSS('font-size', '15px');
      await expect(group.locator('.task-row__title')).toHaveCSS('font-weight', '700');
    }
    await win.getByRole('button', { name: '紧凑视图', exact: true }).first().click();
    for (const group of groups) {
      await expect(group).toHaveCSS('height', '30px');
      await expect(group.locator('.task-row__title')).toHaveCSS('font-weight', '700');
      await expect(group).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    }
    const directory = groups[0]!;
    const title = directory.locator('.task-row__title');
    const origin = await title.evaluate(el => ({ x: el.getBoundingClientRect().x, y: el.getBoundingClientRect().y }));
    await directory.hover();
    await expect(directory.getByRole('button', { name: '新增子分组' })).toBeVisible();
    await expect(directory).toHaveCSS('height', '30px');
    expect(await title.evaluate(el => ({ x: el.getBoundingClientRect().x, y: el.getBoundingClientRect().y }))).toEqual(origin);
    for (const title of ['复核清单', '确认窗口']) {
      await expect(row(win, title).locator('.task-row__title')).toHaveCSS('color', 'rgb(220, 38, 38)');
    }

    await groups[0]!.hover();
    await groups[0]!.getByRole('button', { name: '新增子分组' }).click();
    const subgroupInput = win.getByPlaceholder('添加子分组…（回车创建，Esc 取消）');
    await subgroupInput.fill('未保存的目录');
    await win.getByRole('button', { name: '紧凑视图', exact: true }).first().click();
    await expect(subgroupInput).toHaveCount(0);
    await expect(row(win, '未保存的目录')).toHaveCount(0);

    await groups[0]!.hover();
    await groups[0]!.getByRole('button', { name: '新增子分组' }).click();
    await expect(subgroupInput).toHaveValue('');
    await subgroupInput.fill('新建目录');
    await win.getByRole('button', { name: '保存子分组' }).click();
    await expect(row(win, '新建目录')).toBeVisible();
    await expect(subgroupInput).toBeFocused();
    await subgroupInput.press('Escape');
    await expect(subgroupInput).toHaveCount(0);
  } finally { await app.close(); }
});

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
  await h.win.getByRole('button', { name: '紧凑视图', exact: true }).first().click();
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
    await input.fill('未保存的子任务');
    await row(h.win, '子级叶子').locator('.task-row__title').click();
    await expect(input).toHaveCount(0);
    await expect(row(h.win, '未保存的子任务')).toHaveCount(0);
    await leaf.locator('.task-row__status').click();
    await h.win.getByRole('option', { name: '进行中', exact: true }).click();
    await expect(leaf.locator('.task-row__status')).toHaveClass(/is-doing/);
    await h.win.locator('.task-list').screenshot({ path: test.info().outputPath('compact-subtasks.png') });
    await h.win.getByRole('button', { name: '卡片视图', exact: true }).first().click();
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
