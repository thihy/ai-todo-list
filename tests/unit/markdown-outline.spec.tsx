// @vitest-environment happy-dom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { extractMarkdownOutline } from '@ai-todo/app-ui';
import { MarkdownEditor } from '@ai-todo/documents/renderer';

let root: Root | undefined;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  try { localStorage.setItem('todo-list.mdView', 'write'); } catch { /* noop */ }
});

afterEach(() => {
  if (root) act(() => root.unmount());
  container.remove();
  try { localStorage.removeItem('todo-list.mdView'); } catch { /* noop */ }
});

describe('Markdown outline', () => {
  it('extracts headings with stable ids and source lines', () => {
    expect(extractMarkdownOutline('# 总览\n\n正文\n\n### 细节', 'outline-test')).toEqual([
      { id: 'outline-test-0', text: '总览', depth: 1, line: 1 },
      { id: 'outline-test-1', text: '细节', depth: 3, line: 5 },
    ]);
  });

  it('shows outline entries and focuses the source line on click', async () => {
    root = createRoot(container);
    act(() => {
      root.render(
        <MarkdownEditor
          docId="doc-1"
          value={'# 总览\n\n正文\n\n### 细节'}
          version={1}
          onSave={async () => undefined}
          saving={false}
          error={null}
        />,
      );
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="文档大纲"]')!.click();
    });
    const dialog = container.querySelector('[aria-label="文档大纲"][role="dialog"]');
    expect(dialog).toBeTruthy();
    expect(dialog!.textContent).toContain('总览');
    expect(dialog!.textContent).toContain('细节');

    await act(async () => {
      [...dialog!.querySelectorAll<HTMLButtonElement>('.md-editor__outline-item')]
        .find(button => button.textContent === '细节')!
        .click();
    });
    const textarea = container.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(textarea.selectionStart).toBe(10);
    expect(textarea.selectionEnd).toBe(10);
    expect(container.querySelector('.md-editor__outline')).toBeNull();
  });
});
