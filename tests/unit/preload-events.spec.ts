import { expect, it, vi } from 'vitest';
import type { TodoListApi } from '../../packages/desktop/app/shared/todo-list-api';

const electron = vi.hoisted(() => ({
  contextBridge: { exposeInMainWorld: vi.fn() },
  ipcRenderer: { on: vi.fn(), removeListener: vi.fn() },
  webUtils: {},
}));
vi.mock('electron', () => electron);

it('subscribes only to declared push events and removes the registered listener', async () => {
  await import('../../packages/desktop/app/preload/index');
  const bridge = electron.contextBridge.exposeInMainWorld.mock.calls.find(([name]) => name === 'todoList');
  const api = bridge?.[1] as TodoListApi;
  const callback = vi.fn();

  api.on('unknown:event' as Parameters<TodoListApi['on']>[0], callback)();
  expect(electron.ipcRenderer.on).not.toHaveBeenCalled();

  const unsubscribe = api.on('app:data-changed', callback);
  const [[event, listener]] = electron.ipcRenderer.on.mock.calls;
  expect(event).toBe('app:data-changed');
  listener({}, { scope: 'todos' });
  expect(callback).toHaveBeenCalledWith({ scope: 'todos' });
  unsubscribe();
  expect(electron.ipcRenderer.removeListener).toHaveBeenCalledWith(event, listener);
});
