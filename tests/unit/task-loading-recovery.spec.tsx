// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useTodo, useTodos } from '../../packages/desktop/app/renderer/hooks/useTodoListApi';
vi.mock('../../packages/desktop/app/renderer/data-bus', () => ({ useDataVersion: () => 0 }));
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });

it('a failed list refresh preserves rows, ends loading and can retry', async () => {
  const list = vi.fn().mockResolvedValueOnce({ ok: true, data: [{ id: 'a', title: 'keep me' }] })
    .mockResolvedValueOnce({ ok: false, message: 'read failed' })
    .mockResolvedValueOnce({ ok: true, data: [{ id: 'b' }] });
  Object.assign(window, { todoList: { todo: { list } } });
  let state!: ReturnType<typeof useTodos>;
  function View() { state = useTodos({}); return null; }
  await act(async () => { root.render(<View />); });
  await act(async () => { await state.refresh(); });
  expect(state.data[0].id).toBe('a'); expect(state.loading).toBe(false); expect(state.error).toBe('read failed');
  await act(async () => { await state.refresh(); });
  expect(state.data[0].id).toBe('b'); expect(state.error).toBe('');
});

it('a late response cannot replace the newly selected task', async () => {
  let finishOld!: (value: unknown) => void;
  const get = vi.fn().mockReturnValueOnce(new Promise(resolve => { finishOld = resolve; }))
    .mockResolvedValueOnce({ ok: true, data: { id: 'new' } });
  Object.assign(window, { todoList: { todo: { get } } });
  let state!: ReturnType<typeof useTodo>;
  function View({ id }: { id: string }) { state = useTodo(id); return null; }
  await act(async () => { root.render(<View id="old" />); });
  await act(async () => { root.render(<View id="new" />); });
  await act(async () => { finishOld({ ok: true, data: { id: 'old' } }); });
  expect(state.todo?.id).toBe('new'); expect(state.loading).toBe(false);
});

it('a rejected detail refresh keeps cached content with an error', async () => {
  const get = vi.fn().mockResolvedValueOnce({ ok: true, data: { id: 'a' } }).mockRejectedValueOnce(Error('unavailable'));
  Object.assign(window, { todoList: { todo: { get } } });
  let state!: ReturnType<typeof useTodo>;
  function View() { state = useTodo('a'); return null; }
  await act(async () => { root.render(<View />); });
  await act(async () => { await state.refresh(); });
  expect(state.todo?.id).toBe('a'); expect(state.error).toBe('unavailable'); expect(state.loading).toBe(false);
});
