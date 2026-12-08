// @vitest-environment happy-dom
// Mermaid 图弹窗：点击文档内图表弹出全屏查看层，弹窗内 Ctrl/⌘+滚轮缩放、
// Esc 或点击背景关闭。mermaid.render 用 mock 固定输出，断言走真实交互路径。
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mermaid = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(async () => ({ svg: '<svg viewBox="0 0 100 50"><rect width="10" height="10"/></svg>' })),
}));
vi.mock('mermaid', () => ({ default: mermaid }));

import { MarkdownText } from '../../packages/app-ui/src/components/markdown.js';

describe('mermaid lightbox', () => {
  let container: HTMLElement;
  let root: Root;

  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

  beforeEach(() => {
    mermaid.render.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('opens the diagram in a lightbox on click, zooms with ctrl+wheel and closes on Escape', async () => {
    act(() => {
      root.render(React.createElement(MarkdownText, { text: '```mermaid\ngraph TD; A-->B\n```' }));
    });
    await act(async () => {});
    const openable = await vi.waitFor(() => {
      const element = container.querySelector('.ai-mermaid--openable');
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });

    act(() => { openable.click(); });
    const overlay = document.querySelector('.ai-mermaid-lightbox');
    expect(overlay).not.toBeNull();

    const body = overlay!.querySelector('.ai-mermaid-lightbox__body') as HTMLElement;
    act(() => {
      // happy-dom's WheelEvent drops the ctrlKey init value, so it is set explicitly.
      const wheel = new WheelEvent('wheel', { deltaY: -100, bubbles: true });
      Object.defineProperty(wheel, 'ctrlKey', { value: true });
      overlay!.dispatchEvent(wheel);
    });
    expect(Number(body.style.getPropertyValue('--ai-mermaid-zoom'))).toBeGreaterThan(1);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(document.querySelector('.ai-mermaid-lightbox')).toBeNull();
  });

  it('closes the lightbox when the backdrop is clicked', async () => {
    act(() => {
      root.render(React.createElement(MarkdownText, { text: '```mermaid\ngraph TD; A-->B\n```' }));
    });
    await act(async () => {});
    const openable = await vi.waitFor(() => {
      const element = container.querySelector('.ai-mermaid--openable');
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });

    act(() => { openable.click(); });
    const overlay = document.querySelector('.ai-mermaid-lightbox') as HTMLElement;
    expect(overlay).not.toBeNull();

    act(() => { overlay.click(); });
    expect(document.querySelector('.ai-mermaid-lightbox')).toBeNull();
  });
});
