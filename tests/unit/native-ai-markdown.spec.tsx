// @vitest-environment happy-dom
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { MarkdownText } from '@ai-todo/app-ui';

vi.mock('mermaid', () => {
  const api = {
    initialize: vi.fn(),
    render: vi.fn(async () => ({ svg: '<svg data-mermaid="sequence">sequence</svg>' })),
  };
  return { default: api, ...api };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('application Markdown renderer', () => {
  it('marks only checklist rows for checkbox layout', () => {
    const html = renderToStaticMarkup(<MarkdownText text={'- [ ] 待办\n- [x] 完成\n- 普通项'} />);
    expect(html.match(/class="markdown-task-item"/g)).toHaveLength(2);
    expect(html).toContain('<li><p>普通项</p></li>');
  });
  it('renders GFM, math and footnotes while treating raw HTML as text', () => {
    const html = renderToStaticMarkup(<MarkdownText text={'# 标题\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n$x^2$\n\n脚注[^1]\n\n[^1]: 说明\n\n<script>alert(1)</script>'} />);
    expect(html).toContain('<h1>标题</h1>');
    expect(html).toContain('<table>');
    expect(html).toContain('katex');
    expect(html).toContain('说明');
    expect(html).not.toContain('<script>');
  });
  it('rejects script URLs and unresolved local images but supports authorized attachment URLs', () => {
    const html = renderToStaticMarkup(<MarkdownText text={'[bad](javascript:alert)\n\n![local](/private.png)\n\n![ok](attachment://known)'} pathImages={{ resolve: path => path === 'attachment://known' ? 'data:image/png;base64,AQID' : undefined }} />);
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain('src="/private.png"');
    expect(html).toContain('src="data:image/png;base64,AQID"');
  });
  it('marks GFM task lists so list markers do not render beside checkboxes', () => {
    const html = renderToStaticMarkup(<MarkdownText text={'- [ ] aaaa\n\n- normal'} />);
    expect(html).toContain('<ul class="ai-task-list">');
    expect(html).toContain('type="checkbox"');
    const normal = renderToStaticMarkup(<MarkdownText text={'- normal'} />);
    expect(normal).not.toContain('ai-task-list');
  });
  it('enables task checkboxes only when callers provide a toggle callback', async () => {
    const onTaskToggle = vi.fn();
    const html = renderToStaticMarkup(
      <MarkdownText text={'- [ ] aaaa'} onTaskToggle={onTaskToggle} />,
    );
    expect(html).toContain('type="checkbox"');
    expect(html).not.toContain('disabled=""');

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<MarkdownText text={'- [ ] aaaa'} onTaskToggle={onTaskToggle} />);
    });
    host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
    await act(async () => { await Promise.resolve(); });
    expect(onTaskToggle).toHaveBeenCalledOnce();
    expect(onTaskToggle.mock.calls[0]![0]).toEqual(
      expect.objectContaining({ checked: true, sourceOffset: expect.any(Number) }),
    );
    expect(onTaskToggle.mock.calls[0]![0].sourceOffset).toBeGreaterThanOrEqual(0);
    await act(async () => { root.unmount(); });
    host.remove();
  });

  it('renders fenced Mermaid sequence diagrams as SVG', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<MarkdownText text={'```mermaid\nsequenceDiagram\nA->>B: hello\n```'} />);
    });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(host.querySelector('.ai-mermaid svg')?.getAttribute('data-mermaid')).toBe('sequence');
    await act(async () => { root.unmount(); });
    host.remove();
  });
});
