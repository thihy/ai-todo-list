import { test, expect } from '@playwright/test';
import { installDocumentPlugin, launchApp } from './helpers';
import type { DrawingScene } from '../../packages/desktop/app/shared/todo-types';

test('manual tabs, legacy links and drawing-host activation share the task workspace', async () => {
  test.setTimeout(90000);
  const h = await launchApp({ compactWindow: { enabled: false } });
  try {
    await installDocumentPlugin(h.app, h.win, 'drawing');
    const ids = await h.win.evaluate(async () => {
      const todo = await window.todoList.todo.create({ title: '统一绘图入口回归' });
      const other = await window.todoList.todo.create({ title: '另一个任务' });
      if (!todo.ok || !other.ok) throw Error('Failed to create tasks');
      const scene = { elements: [{ id: 'entry-probe', type: 'rectangle', x: 0, y: 0, width: 200, height: 100,
        angle: 0, strokeColor: '#000000', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 1,
        strokeStyle: 'solid', roughness: 0, opacity: 100, groupIds: [], frameId: null, index: 'a0', roundness: null,
        seed: 1, version: 1, versionNonce: 1, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false }], appState: {} };
      const first = await window.todoList.drawing.save(todo.data.id, scene, undefined, '主架构图');
      const second = await window.todoList.drawing.save(todo.data.id, scene, undefined, '分支图');
      const foreign = await window.todoList.drawing.save(other.data.id, scene, undefined, '其他任务画布');
      if (!first.ok || !second.ok || !foreign.ok) throw Error('Failed to create drawings');
      await window.todoList.todo.setSelectedDoc(todo.data.id, `g:${second.data.id}`);
      location.hash = `/todo/${todo.data.id}?drawing=${encodeURIComponent(second.data.id)}`;
      return { todoId: todo.data.id, otherId: other.data.id, first: first.data.id, second: second.data.id, foreign: foreign.data.id };
    });
    const closeGuide = async (waitForIt = false) => {
      const guide = h.win.getByRole('dialog', { name: '今日待办', exact: true });
      if (waitForIt) await guide.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => undefined);
      if (await guide.isVisible()) {
        await guide.getByRole('button', { name: '关闭', exact: true }).click();
        await expect(guide).toHaveCount(0);
      }
    };
    const firstTab = h.win.getByRole('tab', { name: /主架构图/ });
    const secondTab = h.win.getByRole('tab', { name: /分支图/ });
    await closeGuide(true);
    await secondTab.click();
    await expect(secondTab).toHaveAttribute('aria-selected', 'true');
    await firstTab.click();
    await expect(firstTab).toHaveAttribute('aria-selected', 'true');
    await h.win.evaluate(ids => { location.hash = `/todo/${ids.todoId}?drawing=${encodeURIComponent(ids.second)}`; }, ids);
    await expect(secondTab).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => h.win.evaluate(() => location.hash)).toBe(`#/todo/${ids.todoId}?drawing=${encodeURIComponent(ids.second)}`);
    await expect(h.win.getByRole('button', { name: '← 返回 TODO', exact: true })).toHaveCount(0);
    await expect(h.win.locator('.docs-workspace__pane.is-active .docs-workspace__excalidraw .excalidraw')).toBeVisible();
    await firstTab.click();
    await expect(firstTab).toHaveAttribute('aria-selected', 'true');
    // A newly created sibling was not in the mounted DocumentsView list yet.
    // Host navigation must refresh that list before any fallback can replace it.
    const late = await h.win.evaluate(async ids => {
      const source = await window.todoList.drawing.read(ids.first);
      if (!source.ok) throw Error('Failed to read source');
      const created = await window.todoList.drawing.save(ids.todoId, source.data as DrawingScene, undefined, '刚创建的画布');
      if (!created.ok) throw Error('Failed to create sibling');
      const exported = await window.todoList.drawing.export(created.data.id);
      return { id: created.data.id, ok: exported.ok };
    }, ids);
    expect(late.ok).toBe(true);
    await expect(h.win.getByRole('tab', { name: /刚创建的画布/ })).toHaveAttribute('aria-selected', 'true');
    await h.win.evaluate(async id => { for (let index = 0; index < 8; index++) await window.todoList.document.create({ todoId: id, title: `较长的文档标签_${index}` }); }, ids.todoId);
    await expect(h.win.getByRole('tab')).toHaveCount(12);
    const workspaceBounds = await h.win.locator('.docs-workspace').boundingBox();
    const fullscreenBounds = await h.win.getByRole('button', { name: '全屏编辑', exact: true }).boundingBox();
    expect(fullscreenBounds!.x + fullscreenBounds!.width).toBeLessThanOrEqual(workspaceBounds!.x + workspaceBounds!.width);
    await firstTab.click();
    await expect.poll(() => h.win.evaluate(() => location.hash)).toBe(`#/todo/${ids.todoId}`);
    const fullscreen = h.win.getByRole('button', { name: '全屏编辑', exact: true });
    await fullscreen.click();
    await expect(firstTab).toHaveAttribute('aria-selected', 'true');
    await h.win.locator('.fullscreen-doc__header').getByRole('button', { name: '退出全屏', exact: true }).click();
    await expect(firstTab).toHaveAttribute('aria-selected', 'true');
    // This invokes the actual main-process DrawingCanvasHost navigation and
    // canvas-ready/export handshake, the same path used by AI drawing tools.
    const exported = await h.win.evaluate(id => window.todoList.drawing.export(id), ids.foreign);
    expect(exported.ok).toBe(true);
    await expect(h.win.getByRole('tab', { name: /其他任务画布/ })).toHaveAttribute('aria-selected', 'true');
    await expect(firstTab).toHaveCount(0);
    await expect.poll(() => h.win.evaluate(() => location.hash)).toBe(`#/todo/${ids.otherId}?drawing=${encodeURIComponent(ids.foreign)}`);
    // Return through the host to a task with an existing, different remembered tab.
    const returned = await h.win.evaluate(id => window.todoList.drawing.export(id), ids.second);
    expect(returned.ok).toBe(true);
    await expect(secondTab).toHaveAttribute('aria-selected', 'true');
    const persisted = await h.win.evaluate(async id => {
      const todo = await window.todoList.todo.get(id);
      return todo.ok ? todo.data?.selectedDocTab : null;
    }, ids.todoId);
    expect(persisted).toBe(`g:${ids.second}`);
    await h.win.reload();
    await expect(secondTab).toHaveAttribute('aria-selected', 'true');
    await closeGuide();
    await h.win.screenshot({ path: test.info().outputPath('unified-drawing-workspace.png') });
  } finally { await h.app.close(); }
});
