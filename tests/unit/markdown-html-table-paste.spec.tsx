// @vitest-environment happy-dom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarkdownEditor } from '@ai-todo/documents/renderer';
import { htmlTableToMarkdown } from '@ai-todo/documents/renderer';

let root: Root | undefined;
let container: HTMLDivElement;

vi.mock('@ai-todo/app-ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ai-todo/app-ui')>();
  return {
    ...actual,
    MarkdownText: ({ text }: { text: string }) => (
      React.createElement('div', { 'data-testid': 'preview' }, text)
    ),
  };
});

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

function mountEditor(value: string, todoId?: string): void {
  root = createRoot(container);
  act(() => {
    root.render(
      <MarkdownEditor
        docId="doc-1"
        {...(todoId !== undefined ? { todoId } : {})}
        value={value}
        version={1}
        onSave={async () => undefined}
        saving={false}
        error={null}
      />,
    );
  });
}

describe('HTML table paste', () => {
  it('converts clipboard HTML tables into GFM tables', () => {
    expect(htmlTableToMarkdown(
      '<table><tr><td>Name</td><td>Score</td></tr><tr><td>A</td><td>2</td></tr></table>',
    )).toBe('| Name | Score |\n| --- | --- |\n| A | 2 |');
  });

  it('escapes pipe characters and preserves links', () => {
    expect(htmlTableToMarkdown(
      '<table><tr><th>A | B</th><th>Link</th></tr><tr><td><a href="https://example.com">Site</a></td><td>x</td></tr></table>',
    )).toBe('| A \\| B | Link |\n| --- | --- |\n| [Site](https://example.com) | x |');
  });

  it('pastes an HTML table at the cursor', async () => {
    mountEditor('before', 'todo-table');
    const textarea = container.querySelector<HTMLTextAreaElement>('textarea')!;
    textarea.focus();
    textarea.setSelectionRange(6, 6);

    const dt = new DataTransfer();
    dt.setData('text/html', '<table><tr><td>Name</td></tr><tr><td>A</td></tr></table>');
    await act(async () => {
      textarea.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
      await Promise.resolve();
    });

    expect(textarea.value).toBe('before\n\n| Name |\n| --- |\n| A |');
    expect(textarea.selectionStart).toBe(textarea.value.length);
  });
});
