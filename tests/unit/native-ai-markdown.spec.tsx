// @vitest-environment happy-dom
import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MarkdownText } from '@ai-todo/app-ui';

describe('application Markdown renderer', () => {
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
});
