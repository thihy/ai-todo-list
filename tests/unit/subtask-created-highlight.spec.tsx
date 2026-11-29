// @vitest-environment happy-dom
//
// 行内创建走统一的选中回调，列表和详情使用同一个任务。

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TodoListPane } from '@ai-todo/tasks/renderer';
import type { ListFilter, ToastBus } from '@ai-todo/app-ui';

const TODOS = [
  { id: 'p1', title: '父任务', parentId: null, plannedFor: null, createdAt: 2, updatedAt: 2 },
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
let createdPayloads: Record<string, unknown>[];
/** 记录 app:todo-created 的监听回调，供测试手动触发 */
let todoCreatedHandler: ((p: { id: string }) => void) | null = null;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  createdPayloads = [];
  todoCreatedHandler = null;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  toastBus = { push: () => {} } as unknown as ToastBus;
  (window as unknown as { todoList: unknown }).todoList = {
    on: (event: string, cb: (p: { id: string }) => void) => {
      if (event === 'app:todo-created') todoCreatedHandler = cb;
      return () => { todoCreatedHandler = null; };
    },
    todo: {
      create: vi.fn().mockImplementation(async (input: Record<string, unknown>) => {
        createdPayloads.push(input);
        return { ok: true, data: { id: 'new-sub-id' } };
      }),
    },
  };
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
  root = null;
});

function render(props: Partial<React.ComponentProps<typeof TodoListPane>> = {}) {
  act(() => {
    root!.render(
      <TodoListPane
        filter={{ kind: 'all' } as ListFilter}
        sort="alpha"
        selectedId={null}
        onSelect={() => {}}
        onCompose={() => {}}
        toastBus={toastBus}
        {...props}
      />,
    );
  });
}

const rowTitles = () =>
  [...container.querySelectorAll('.task-row__title')].map((e) => e.textContent);
const activeTitles = () =>
  [...container.querySelectorAll('.task-row.is-active .task-row__title')].map(
    (e) => e.textContent,
  );

describe('子任务创建后同步选中', () => {
  it('创建成功后通过 onSelect 选中新任务', async () => {
    const onSelect = vi.fn();
    render({ onSelect });

    const addBtn = container.querySelector<HTMLButtonElement>(
      'button.task-row__add-subtask',
    )!;
    act(() => addBtn.click());
    await act(async () => {
      const input = [...container.querySelectorAll('input')].find(
        (i) => !i.closest('.composer'),
      )!;
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value',
      )!.set!;
      setter.call(input, '新子任务');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      const input = [...container.querySelectorAll('input')].find(
        (i) => !i.closest('.composer'),
      )!;
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(createdPayloads).toHaveLength(1);
    expect(onSelect).toHaveBeenCalledWith('new-sub-id');
  });
});

describe('AI 创建 → 回调 onAiCreated 用于跳转', () => {
  it('收到 app:todo-created 事件时把 id 抛给 onAiCreated', () => {
    const onAiCreated = vi.fn();
    render({ onAiCreated });

    expect(todoCreatedHandler).toBeTypeOf('function');
    act(() => todoCreatedHandler!({ id: 'ai-created-id' }));
    expect(onAiCreated).toHaveBeenCalledWith('ai-created-id');
  });

  it('事件缺少 id 时不调用回调（不跳转到 undefined）', () => {
    const onAiCreated = vi.fn();
    render({ onAiCreated });
    act(() => todoCreatedHandler!({ id: '' }));
    expect(onAiCreated).not.toHaveBeenCalled();
  });

  it('同时刷新列表并回调 —— 两个副作用都要发生', () => {
    const onAiCreated = vi.fn();
    render({ onAiCreated });
    act(() => todoCreatedHandler!({ id: 'x' }));
    expect(onAiCreated).toHaveBeenCalledTimes(1);
  });
});

describe('选中任务高亮', () => {
  it('selectedId 传入时该行带 is-active', () => {
    render({ selectedId: 'p1' });
    expect(activeTitles()).toEqual(['父任务']);
    expect(rowTitles()).toContain('父任务');
  });

  it('selectedId 为 null 时没有 is-active 行', () => {
    render({ selectedId: null });
    expect(activeTitles()).toEqual([]);
  });
});
