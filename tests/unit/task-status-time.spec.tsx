// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { TaskStatusTime } from '../../packages/desktop/app/renderer/panes/ArchiveVisibility';

// 已完成 / 已取消任务行尾的时间标签。以前渲染成 "2026-11-12（1 天前）"，
// 绝对日期把相对时间挤在括号里，行尾空间一窄就只剩半截。现在只显示相对
// 时间（"1 天前"），绝对日期放在 title 里悬停可见。

let element: HTMLDivElement;
let root: Root;

beforeEach(() => {
  element = document.createElement('div');
  document.body.appendChild(element);
  root = createRoot(element);
});

afterEach(() => {
  act(() => root.unmount());
  element.remove();
});

function render(timestamp: number): string {
  act(() => {
    root.render(<TaskStatusTime timestamp={timestamp} />);
  });
  return element.textContent ?? '';
}

const DAY = 86_400_000;

describe('TaskStatusTime', () => {
  it('一天前的任务只显示相对时间，不带绝对日期', () => {
    const text = render(Date.now() - DAY);
    expect(text).toBe('1 天前');
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(text).not.toContain('（');
  });

  it('今天显示「今天」', () => {
    expect(render(Date.now())).toBe('今天');
  });

  it('绝对日期保留在 title 属性里', () => {
    const timestamp = Date.now() - DAY;
    act(() => {
      root.render(<TaskStatusTime timestamp={timestamp} />);
    });
    const time = element.querySelector('time');
    expect(time).not.toBeNull();
    expect(time?.getAttribute('title')).toBeTruthy();
    expect(time?.getAttribute('dateTime')).toBe(new Date(timestamp).toISOString());
  });

  it('多月前显示「N 个月前」', () => {
    expect(render(Date.now() - 40 * DAY)).toBe('1 个月前');
  });
});
