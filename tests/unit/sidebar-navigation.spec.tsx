// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { Sidebar } from '../../packages/desktop/app/renderer/layout/Sidebar';
vi.mock('../../packages/desktop/app/renderer/components/UserMenu', () => ({ UserMenu: () => null }));
vi.mock('../../packages/desktop/app/renderer/components/PlanGuideModal', () => ({ todayDateKey: () => '2026-11-02' }));
vi.mock('../../packages/desktop/app/renderer/hooks/useTodoListApi', () => ({ useTodos: () => ({ data: [
  { plannedFor: '2026-11-02' }, { plannedFor: null }, { plannedFor: '2026-11-01' },
] }) }));
it('显示真实分区数量并复用筛选、设置与宠物切换', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const select = vi.fn(), settings = vi.fn(), configure = vi.fn();
  const snapshot = vi.fn().mockResolvedValueOnce({ ok: true, data: { enabled: false } }).mockResolvedValueOnce({ ok: true, data: { enabled: true } });
  Object.assign(window, { todoList: { pet: { configure, snapshot } } });
  try {
    act(() => root.render(<Sidebar listFilter={{ kind: 'all' }} onSelectFilter={select} onOpenSettings={settings} />));
    expect([...host.querySelectorAll('.sidebar__count')].map(e => e.textContent)).toEqual(['1', '2', '3']);
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="今日"]')!.click());
    expect(select).toHaveBeenCalledWith({ kind: 'today' });
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="设置"]')!.click());
    expect(settings).toHaveBeenCalledOnce();
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="显示 / 隐藏桌宠"]')!.click());
    expect(configure).toHaveBeenCalledWith({ enabled: true, panelOpen: true });
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="显示 / 隐藏桌宠"]')!.click());
    expect(configure).toHaveBeenLastCalledWith({ enabled: false });
  } finally { act(() => root.unmount()); host.remove(); }
});
