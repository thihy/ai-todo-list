import { expect, test, type Locator, type Page } from '@playwright/test';
import { launchApp } from './helpers';

async function revealDrop(
  win: Page,
  source: Locator,
  target: Locator,
  yFraction: number,
): Promise<() => Promise<void>> {
  const dataTransfer = await win.evaluateHandle(() => new DataTransfer());
  await source.dispatchEvent('dragstart', { dataTransfer });
  const targetBox = await target.boundingBox();
  if (!targetBox) throw new Error('拖拽目标不可见');
  await target.dispatchEvent('dragover', {
    dataTransfer,
    clientX: targetBox.x + targetBox.width / 2,
    clientY: targetBox.y + targetBox.height * yFraction,
  });
  return async () => {
    await target.dispatchEvent('drop', {
      dataTransfer,
      clientX: targetBox.x + targetBox.width / 2,
      clientY: targetBox.y + targetBox.height * yFraction,
    });
    await source.dispatchEvent('dragend', { dataTransfer });
    await dataTransfer.dispose();
  };
}

async function dragWithMouse(
  win: Page,
  source: Locator,
  target: Locator,
  yFraction: number,
): Promise<void> {
  const sourceBox = await source.boundingBox();
  const targetBox = await target.boundingBox();
  if (!sourceBox || !targetBox) throw new Error('拖拽元素不可见');

  await win.mouse.move(sourceBox.x + 20, sourceBox.y + sourceBox.height / 2);
  await win.mouse.down();
  await win.mouse.move(
    targetBox.x + targetBox.width / 2,
    targetBox.y + targetBox.height * yFraction,
    { steps: 12 },
  );
  await win.mouse.up();
}

test('dragging the compact task tree reparents and reorders with displayOrder', async () => {
  test.setTimeout(120_000);
  const handle = await launchApp({ compactWindow: { enabled: false } });
  const { app, win } = handle;
  try {
    await win.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(() => win.evaluate(() => Boolean(window.todoList))).toBe(true);
    const ids = await win.evaluate(async () => {
      const today = new Date().toLocaleDateString('sv-SE');
      await window.todoList.settings.set({ lastPlanGuideDate: today });
      location.hash = '/list/';
      const group = await window.todoList.todo.create({ kind: 'group', title: '产品发布' });
      if (!group.ok) throw Error(group.message);
      const requirements = await window.todoList.todo.create({
        title: '需求梳理',
        parentId: group.data.id,
      });
      const api = await window.todoList.todo.create({
        title: '接口实现',
        parentId: group.data.id,
      });
      const release = await window.todoList.todo.create({ title: '上线检查' });
      if (!requirements.ok || !api.ok || !release.ok) {
        throw Error('测试任务创建失败');
      }
      return {
        group: group.data.id,
        requirements: requirements.data.id,
        api: api.data.id,
        release: release.data.id,
      };
    });

    const list = win.getByRole('region', { name: '任务列表' });
    await expect(list.getByText('上线检查', { exact: true })).toBeVisible();
    await expect(list.getByText('产品发布', { exact: true })).toBeVisible();
    const row = (title: string) => list.locator('.task-row').filter({ hasText: title }).first();

    const cancelInvalidDrop = await revealDrop(win, row('产品发布'), row('需求梳理'), 0.5);
    await expect(row('需求梳理')).toHaveAttribute('data-drop-position', 'invalid');
    await win.screenshot({ path: test.info().outputPath('drag-cycle-rejected.png') });
    await cancelInvalidDrop();

    await row('产品发布').getByRole('button', { name: '折叠子任务' }).click();
    await expect(row('需求梳理')).toBeHidden();

    await dragWithMouse(win, row('上线检查'), row('产品发布'), 0.5);

    await expect.poll(async () => {
      const result = await win.evaluate(id => window.todoList.todo.get(id), ids.release);
      return result.ok ? result.data?.parentId : null;
    }).toBe(ids.group);
    await expect(row('上线检查')).toBeVisible();
    await expect.poll(async () => {
      const result = await win.evaluate(id => window.todoList.progress.list(id), ids.release);
      return result.ok ? result.data[0]?.note : null;
    }).toBe('移动到「产品发布」下');
    const afterReparent = await win.evaluate(async id => {
      const result = await window.todoList.todo.list({ parentId: id });
      return result.ok
        ? result.data
            .slice()
            .sort((a, b) => a.displayOrder - b.displayOrder)
            .map(task => task.title)
        : [];
    }, ids.group);
    expect(afterReparent).toEqual(['需求梳理', '接口实现', '上线检查']);
    const ordersBeforeReorder = await win.evaluate(async id => {
      const result = await window.todoList.todo.list({ parentId: id });
      return result.ok
        ? Object.fromEntries(result.data.map(task => [task.title, task.displayOrder]))
        : {};
    }, ids.group);

    await dragWithMouse(win, row('上线检查'), row('需求梳理'), 0.1);

    await expect.poll(async () => {
      const result = await win.evaluate(async id => {
        const listed = await window.todoList.todo.list({ parentId: id });
        return listed.ok
          ? listed.data
              .slice()
              .sort((a, b) => a.displayOrder - b.displayOrder)
              .map(task => task.title)
          : [];
      }, ids.group);
      return result.join('|');
    }).toBe('上线检查|需求梳理|接口实现');

    const persisted = await win.evaluate(async id => {
      const result = await window.todoList.todo.list({ parentId: id });
      return result.ok
        ? result.data
            .slice()
            .sort((a, b) => a.displayOrder - b.displayOrder)
            .map(task => ({ title: task.title, displayOrder: task.displayOrder }))
        : [];
    }, ids.group);
    expect(persisted.map(task => task.title)).toEqual(['上线检查', '需求梳理', '接口实现']);
    expect(persisted[0]!.displayOrder).toBeLessThan(persisted[1]!.displayOrder);
    expect(persisted[1]!.displayOrder).toBeLessThan(persisted[2]!.displayOrder);
    expect(persisted[1]!.displayOrder).toBe(ordersBeforeReorder['需求梳理']);
    expect(persisted[2]!.displayOrder).toBe(ordersBeforeReorder['接口实现']);
    const activityNotes = await win.evaluate(async id => {
      const result = await window.todoList.progress.list(id);
      return result.ok ? result.data.map(entry => entry.note) : [];
    }, ids.release);
    expect(activityNotes).toContain('调整到「需求梳理」之前');
    await list.screenshot({ path: test.info().outputPath('reordered-task-list.png') });
  } finally {
    await app.close();
  }
});
