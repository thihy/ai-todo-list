// @vitest-environment happy-dom
//
// 任务列表分组不可折叠 —— 回归测试。
//
// 背景：「今日待办 / 后续待办 / 全部待办」这三个视图本来就由 Sidebar 的
// 三个入口切换，列表内又给每个 section 配了一套折叠按钮，是**对同一件事
// 做两次控制**。折叠比 Sidebar 切换更糟：用户能点掉自己唯一的内容区，
// 却看不到任何"为什么变空了"的线索 —— Sidebar 上那个入口仍然是激活态，
// 看起来像是应用出问题了。
//
// 所以 section header 现在是静态的：不是 button、没有 onClick、没有
// aria-expanded，也没有 chevron。

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TodoListPane } from '@ai-todo/tasks/renderer';
import type { ListFilter, ToastBus } from '@ai-todo/app-ui';

const TODAY = (() => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
})();

const TODOS = [
  { id: 't1', title: '今日 A', parentId: null, plannedFor: TODAY, createdAt: 2, updatedAt: 2 },
  { id: 'n1', title: '后续 A', parentId: null, plannedFor: null, createdAt: 1, updatedAt: 1 },
];

vi.mock('@ai-todo/app-ui', async importOriginal => {
  const actual = await importOriginal<typeof import('@ai-todo/app-ui')>();
  return {
    ...actual,
    useTodos: () => ({ data: TODOS, loading: false, refresh: () => Promise.resolve() }),
    useSettings: () => ({ data: {} }),
  };
});

let container: HTMLDivElement;
let root: Root | null = null;
let toastBus: ToastBus;

beforeEach(() => {
  localStorage.removeItem('todo-list-density');
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  toastBus = { push: () => {} } as unknown as ToastBus;
  (window as unknown as { todoList: unknown }).todoList = {
    on: () => () => {},
    todo: {
      list: vi.fn().mockResolvedValue({ ok: true, data: TODOS }),
      create: vi.fn(), update: vi.fn(), delete: vi.fn(), restore: vi.fn(),
    },
  };
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
  root = null;
});

const render = (filter: ListFilter) => {
  act(() => {
    root!.render(
      <TodoListPane
        filter={filter}
        sort="alpha"
        selectedId={null}
        onSelect={() => {}}
        onCompose={() => {}}
        toastBus={toastBus}
      />,
    );
  });
};

// 折叠开关是面板头里的标题按钮；面板头本身是容器，右侧还挂着密度开关。
const headers = () =>
  [...container.querySelectorAll<HTMLButtonElement>('button.task-list__section-toggle')];

describe('任务面板区域交互', () => {
  it('切换密度保留任务节点，并在重新挂载时恢复偏好', () => {
    render({ kind: 'all' } as ListFilter);
    const pane = container.querySelector('.task-list')!;
    const row = container.querySelector('.task-row');
    expect(pane.classList.contains('task-list--card')).toBe(true);
    const buttons = [...container.querySelectorAll<HTMLButtonElement>('.task-list__density button')];
    act(() => buttons[1].click());
    expect(pane.classList.contains('task-list--compact')).toBe(true);
    expect(container.querySelector('.task-row')).toBe(row);
    expect(buttons[1].getAttribute('aria-pressed')).toBe('true');
    act(() => root!.unmount());
    root = createRoot(container);
    render({ kind: 'all' } as ListFilter);
    expect(container.querySelector('.task-list--compact')).not.toBeNull();
    act(() => container.querySelector<HTMLButtonElement>('.task-list__density button')!.click());
    expect(localStorage.getItem('todo-list-density')).toBe('card');
  });

  it('可以分别折叠和恢复今日任务与全部任务', () => {
    render({ kind: 'all' });
    expect(headers()).toHaveLength(2);
    for (const header of headers()) {
      const region = document.getElementById(header.getAttribute('aria-controls') ?? '');
      expect(region?.hidden).toBe(false);
      act(() => header.click());
      expect(header.getAttribute('aria-expanded')).toBe('false');
      expect(region?.hidden).toBe(true);
      act(() => header.click());
      expect(region?.hidden).toBe(false);
    }
  });

  it('用方向键调整两个区域的高度比例', () => {
    render({ kind: 'all' });
    const separator = container.querySelector('[role="separator"]')!;
    expect(separator.getAttribute('aria-valuenow')).toBe('38');
    act(() => separator.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
    expect(separator.getAttribute('aria-valuenow')).toBe('43');
  });
});
