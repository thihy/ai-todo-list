import { test, expect } from '@playwright/test';
import { installDocumentPlugin, launchApp } from './helpers';
import {
  layoutDrawingGraph,
  layoutDrawingSpec,
} from '@ai-todo/plugin-editor-drawing/main';
import { complexProjectGraph } from '../fixtures/complex-project-graph';
import { writeFileSync } from 'node:fs';

test('complex skeleton batches remain in the real canvas and persisted file', async () => {
  test.setTimeout(90000);
  const h = await launchApp({ compactWindow: { enabled: false } });
  try {
    await installDocumentPlugin(h.app, h.win, 'drawing');
    const target = await h.win.evaluate(async () => {
      const t = await window.todoList.todo.create({ title: '复杂绘图提交回归' });
      if (!t.ok) throw Error(t.message);
      const d = await window.todoList.drawing.save(t.data.id, { elements: [], appState: {} });
      if (!d.ok) throw Error(d.message);
      location.hash = `/todo/${t.data.id}?drawing=${encodeURIComponent(d.data.id)}`;
      return { todoId: t.data.id, drawingId: d.data.id };
    });
    const guide = h.win.getByRole('dialog', { name: '今日待办', exact: true });
    if (await guide.isVisible()) await guide.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(h.win.locator('[aria-label="绘图画布"]')).toBeVisible();
    await h.app.evaluate(({ ipcMain }) => {
      const original = (ipcMain as any)._invokeHandlers.get('__todo_router__');
      (globalThis as any).__complexAck = null;
      ipcMain.removeHandler('__todo_router__');
      ipcMain.handle('__todo_router__', (event, channel, request) => {
        if (channel === 'drawing.applied') (globalThis as any).__complexAck = request;
        return original(event, channel, request);
      });
    });
    const skeletons = await layoutDrawingGraph(complexProjectGraph);
    // Wait for the actual editor API and its ready handshake, not just its wrapper.
    await expect(h.win.locator('.excalidraw')).toBeVisible();
    const initial = layoutDrawingSpec({ nodes: [{ key: 'existing', kind: 'rectangle', text: '已有界面', column: 0, row: 0 }], edges: [] });
    await h.app.evaluate(({ BrowserWindow }, payload) => {
      BrowserWindow.getAllWindows().find(w => !w.webContents.getURL().includes('#/compact'))!.webContents.send('app:drawing-apply', payload);
    }, { ...target, opId: 'initial', skeletons: initial });
    await expect.poll(() => h.app.evaluate(() => (globalThis as any).__complexAck), { timeout: 15000 }).toMatchObject({ opId: 'initial', ok: true });
    await h.app.evaluate(({ BrowserWindow }, payload) => {
      BrowserWindow.getAllWindows().find(w => !w.webContents.getURL().includes('#/compact'))!.webContents.send('app:drawing-apply', payload);
    }, { ...target, opId: 'complex-regression', skeletons });
    await expect.poll(() => h.app.evaluate(() => (globalThis as any).__complexAck), { timeout: 15000 }).toMatchObject({ opId: 'complex-regression', ok: true });
    // Allow the 600ms editor autosave to run: a correct explicit save must
    // survive any delayed callback from the previous scene.
    await h.win.waitForTimeout(1500);
    await expect.poll(() => h.win.evaluate(async id => {
      const read = await window.todoList.drawing.read(id);
      if (!read.ok) throw Error(read.message);
      return (read.data as any).elements.length;
    }, target.drawingId)).toBeGreaterThanOrEqual(skeletons.length);
    const countActive = () => h.win.evaluate(async id => {
      const read = await window.todoList.drawing.read(id);
      if (!read.ok) throw Error(read.message);
      return (read.data as any).elements.filter((element: any) => !element.isDeleted).length;
    }, target.drawingId);
    const after = await countActive();
    const routing = await h.win.evaluate(async id => {
      const scene = await window.todoList.drawing.read(id);
      if (!scene.ok) throw Error(scene.message);
      return (scene.data as any).elements.filter((e: any) => e.type === 'arrow' && !e.isDeleted).flatMap((e: any) => e.points.slice(1).map((point: number[], i: number) => ({ id: e.id, dx: Math.abs(point[0]! - e.points[i][0]), dy: Math.abs(point[1]! - e.points[i][1]) })));
    }, target.drawingId);
    for (const segment of routing) expect(Math.min(segment.dx, segment.dy), segment.id).toBeLessThan(1);
    if (await guide.isVisible()) await guide.getByRole('button', { name: '关闭', exact: true }).click();
    await h.win.locator('.excalidraw').click({ position: { x: 20, y: 180 } });
    await h.win.keyboard.press('Control+z');
    await expect.poll(countActive).toBeLessThan(after);
    // No confirmation modal is involved in the keyboard undo path.
    await expect(h.win.getByRole('dialog')).toHaveCount(0);
    await h.win.keyboard.press('Control+Shift+z');
    await expect.poll(countActive).toBe(after);
    await h.win.keyboard.press('Shift+Digit1');
    await h.win.screenshot({ path: test.info().outputPath('complex-canvas.png') });
    const image = await h.win.evaluate(id => window.todoList.drawing.export(id), target.drawingId);
    if (!image.ok || !image.data.dataUrl) throw Error('Real drawing export failed');
    writeFileSync(test.info().outputPath('complex-graph.png'), Buffer.from(image.data.dataUrl.split(',')[1]!, 'base64'));
  } finally { await h.app.close(); }
});
