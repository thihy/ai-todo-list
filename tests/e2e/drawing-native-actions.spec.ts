import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { installDocumentPlugin, launchApp, type AppHandle } from './helpers';
import { DECLARED_NATIVE_ACTIONS, nativeActionGuidance } from '../../packages/contracts/src/drawing-native-actions';

async function installAckRecorder(handle: AppHandle) {
  await handle.app.evaluate(({ ipcMain }) => {
    const original = (ipcMain as any)._invokeHandlers.get('__todo_router__');
    (globalThis as any).__nativeActionAcks = {};
    ipcMain.removeHandler('__todo_router__');
    ipcMain.handle('__todo_router__', (event, channel, request) => {
      if (channel === 'drawing.contextResult' || channel === 'drawing.engineResult') (globalThis as any).__nativeActionAcks[request.opId] = request;
      return original(event, channel, request);
    });
  });
}
async function bridge(handle: AppHandle, event: string, payload: any, timeout = 10000): Promise<any> {
  await handle.app.evaluate(({ BrowserWindow }, { event, payload }) => {
    BrowserWindow.getAllWindows().find(window => !window.webContents.getURL().includes('#/compact'))!.webContents.send(event, payload);
  }, { event, payload });
  await expect.poll(() => handle.app.evaluate((_electron, id) => !!(globalThis as any).__nativeActionAcks[id], payload.opId), { timeout }).toBe(true);
  return handle.app.evaluate((_electron, id) => { const value = (globalThis as any).__nativeActionAcks[id]; delete (globalThis as any).__nativeActionAcks[id]; return value; }, payload.opId);
}

test('embedded native zoom fits bounds using editor-local toolbar and property-panel offsets', async () => {
  const handle = await launchApp({ compactWindow: { enabled: false } });
  try {
    await installDocumentPlugin(handle.app, handle.win, 'drawing');
    await installAckRecorder(handle);
    const fixture = JSON.parse(readFileSync(resolve('tests/fixtures/native-actions.excalidraw'), 'utf8'));
    const drawingId = await handle.win.evaluate(async fixture => {
      const task = await window.todoList.todo.create({ title: '嵌入画布缩放回归' }); if (!task.ok) throw Error(task.message);
      const drawing = await window.todoList.drawing.save(task.data.id, fixture); if (!drawing.ok) throw Error(drawing.message);
      location.hash = `/todo/${task.data.id}?drawing=${encodeURIComponent(drawing.data.id)}`;
      return drawing.data.id;
    }, fixture);
    await expect(handle.win.locator('.excalidraw canvas').first()).toBeVisible();
    const guide = handle.win.getByRole('dialog', { name: '今日待办', exact: true });
    if (await guide.isVisible()) await guide.getByRole('button', { name: '关闭', exact: true }).click();
    const context = () => bridge(handle, 'app:drawing-context', { drawingId, opId: randomUUID() });
    for (const selected of [[], ['a']]) {
      const initial = await context();
      const result = await bridge(handle, 'app:drawing-engine', { drawingId, opId: randomUUID(), kind: 'native-action', baseRevision: initial.context.revision, action: 'zoomToFit', elementIds: selected });
      expect(result.ok).toBe(true);
      const actual = await context();
      const viewport = actual.context.viewport;
      expect(viewport.zoom).toBeGreaterThan(0.1);
      for (const element of actual.context.elements) {
        if (element.isDeleted) continue;
        const x = (element.x + viewport.scrollX) * viewport.zoom;
        const y = (element.y + viewport.scrollY) * viewport.zoom;
        expect(x).toBeGreaterThanOrEqual(-1);
        expect(y).toBeGreaterThanOrEqual(-1);
        expect(x + element.width * viewport.zoom).toBeLessThanOrEqual(viewport.width + 1);
        expect(y + element.height * viewport.zoom).toBeLessThanOrEqual(viewport.height + 1);
      }
    }
    await handle.win.screenshot({ path: test.info().outputPath('embedded-native-zoom.png') });
  } finally { await handle.app.close(); }
});
