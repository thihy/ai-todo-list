// @vitest-environment happy-dom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MarkdownEditor } from '@ai-todo/documents/renderer';

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  try { localStorage.setItem('todo-list.mdView', 'write'); } catch { /* noop */ }
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  try { localStorage.removeItem('todo-list.mdView'); } catch { /* noop */ }
});

describe('MarkdownEditor table insertion', () => {
  it('inserts a table surrounded by blank lines', async () => {
    root = createRoot(container);
    act(() => {
      root.render(
        <MarkdownEditor
          docId="doc-1"
          value={'标题\n正文'}
          version={1}
          onSave={async () => undefined}
          saving={false}
          error={null}
        />,
      );
    });
    const textarea = container.querySelector<HTMLTextAreaElement>('textarea')!;
    textarea.focus();
    textarea.setSelectionRange(5, 5);

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="表格"]')!.click();
    });

    expect(textarea.value).toBe(
      '标题\n正文\n\n| 列 1 | 列 2 |\n| --- | --- |\n| 内容 1 | 内容 2 |',
    );
    expect(textarea.selectionStart).toBe(textarea.value.length);
    expect(textarea.selectionEnd).toBe(textarea.value.length);
  });
});
