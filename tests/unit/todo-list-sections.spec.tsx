// @vitest-environment happy-dom
//
// 各视图下任务列表显示哪些 section —— 回归测试。
//
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TodoListPane } from '@ai-todo/tasks/renderer';
import type { ListFilter, ToastBus } from '@ai-todo/app-ui';

// 构造一组覆盖三种分组的任务：2 个今日（plannedFor = 今天）+ 3 个非今日，
// 外加一个子任务，让「全部」视图下的树真的有多层。
const TODAY = (() => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
})();

const TODOS = [
  { id: 't1', title: '今日 A', parentId: null, plannedFor: TODAY, createdAt: 5, updatedAt: 5 },
  { id: 't2', title: '今日 B', parentId: null, plannedFor: TODAY, createdAt: 4, updatedAt: 4 },
  { id: 'n1', title: '后续 A', parentId: null, plannedFor: null, createdAt: 3, updatedAt: 3 },
  { id: 'n2', title: '后续 B', parentId: null, plannedFor: null, createdAt: 2, updatedAt: 2 },
  { id: 'n3', title: '后续 C', parentId: null, plannedFor: null, createdAt: 1, updatedAt: 1 },
  { id: 's1', title: '子任务', parentId: 'n1', plannedFor: null, createdAt: 6, updatedAt: 6 },
];

// 没有任何任务被安排到今日 —— 统一视图的「今日任务」半区为空。
const NO_TODAY_TODOS = TODOS.filter((t) => t.plannedFor !== TODAY);

// mock 的 useTodos 读这个可变列表，需要空/无今日数据的用例自行替换。
let todos = TODOS;

// 覆盖 useTodos：TodoListPane 走的是 repoFilter（这里各视图都返回 {}），
// 所以统一喂同一份数据，让 section 之间的差异纯粹来自渲染条件。
vi.mock('@ai-todo/app-ui', async importOriginal => {
  const actual = await importOriginal<typeof import('@ai-todo/app-ui')>();
  return {
    ...actual,
    useTodos: () => ({ data: todos, loading: false, refresh: () => Promise.resolve() }),
    useSettings: () => ({ data: {} }),
  };
});

let container: HTMLDivElement;
let root: Root | null = null;
let toastBus: ToastBus;

beforeEach(() => {
  todos = TODOS;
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

function renderWith(filter: ListFilter) {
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
}

/** 可见的 section 标题，按 DOM 顺序。 */
const sectionTitles = () =>
  [...container.querySelectorAll(
    '.planned-section__title, .non-today-section__title, .other-section__title',
  )].map((e) => e.textContent);

describe('TodoListPane 视图 → section 组合', () => {
  it('「任务」同时显示今日任务和完整任务树', () => {
    renderWith({ kind: 'all' });
    expect(sectionTitles()).toEqual(['今日任务', '全部任务']);
  });

  it('完整任务树保留所有根任务，今日任务在上区也可见', () => {
    renderWith({ kind: 'all' });
    // 5 个根任务（t1/t2/n1/n2/n3），子任务 s1 嵌在 n1 下，不占根位。
    const roots = container.querySelectorAll('.other-section__list > li');
    expect(roots).toHaveLength(5);
    expect(container.querySelectorAll('.planned-section__list > li')).toHaveLength(2);
    expect(container.querySelector('.non-today-section')).toBeNull();
  });

  it('「今日」在工具栏显示一次「今日待办」', () => {
    renderWith({ kind: 'today' });
    expect(sectionTitles()).toEqual([]);
    expect(container.querySelector('.task-list__view-label')?.textContent).toBe('今日待办');
    expect(container.querySelector('.planned-section__list.task-list__root-tasks')).not.toBeNull();
  });

  it('「后续待办」只显示「后续待办」', () => {
    renderWith({ kind: 'non-today' });
    expect(sectionTitles()).toEqual(['后续待办']);
  });

  it('旧筛选仍显示各自的单独区域', () => {
    for (const kind of ['today', 'non-today'] as const) {
      renderWith({ kind } as ListFilter);
      expect(container.querySelectorAll('.planned-section, .non-today-section, .other-section')).toHaveLength(1);
    }
  });

  it('「全部」下子任务仍跟随父任务嵌套展示', () => {
    renderWith({ kind: 'all' });
    // s1 挂在 n1 下 → 出现在 n1 的子列表里，而不是顶层。
    const nested = container.querySelectorAll('.other-section__list ul li');
    expect(nested.length).toBeGreaterThan(0);
  });

  it('「今日任务」为空时收起为自然高度，不渲染拖拽把手', () => {
    todos = NO_TODAY_TODOS;
    renderWith({ kind: 'all' });
    const planned = container.querySelector('.planned-section')!;
    expect(planned.className).toContain('planned-section--empty');
    expect(container.querySelector('[role="separator"]')).toBeNull();
    const hint = container.querySelector('.task-list__section-empty');
    expect(hint?.textContent).toContain('今天还没有安排任务');
    // 下半区仍然有标题和行，不因上半区为空而失去名字。
    expect(container.querySelector('.other-section__header')).not.toBeNull();
    expect(container.querySelectorAll('.other-section__list > li').length).toBeGreaterThan(0);
  });

  it('「全部」整体为空时只渲染一个空态', () => {
    todos = [];
    renderWith({ kind: 'all' });
    expect(container.querySelectorAll('.planned-section, .other-section')).toHaveLength(0);
    expect(container.querySelector('.task-list__empty--fill')).not.toBeNull();
    expect(container.querySelector('[role="separator"]')).toBeNull();
  });
});
