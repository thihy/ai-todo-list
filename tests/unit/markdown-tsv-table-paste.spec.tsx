// @vitest-environment happy-dom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarkdownEditor, tsvTableToMarkdown } from '@ai-todo/documents/renderer';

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

describe('TSV table paste', () => {
  it('converts spreadsheet TSV into a GFM table', () => {
    expect(tsvTableToMarkdown('Name\tScore\nA\t2\nB\t3')).toBe(
      '| Name | Score |\n| --- | --- |\n| A | 2 |\n| B | 3 |',
    );
  });

  it('leaves single-column or single-row text alone', () => {
    expect(tsvTableToMarkdown('one\ttwo')).toBeNull();
    expect(tsvTableToMarkdown('one\ntwo')).toBeNull();
    expect(tsvTableToMarkdown('plain\ttext')).toBeNull();
  });

  it('pastes TSV as a Markdown block at the cursor', async () => {
    mountEditor('before', 'todo-tsv');
    const textarea = container.querySelector<HTMLTextAreaElement>('textarea')!;
    textarea.focus();
    textarea.setSelectionRange(6, 6);

    const dt = new DataTransfer();
    dt.setData('text/plain', 'Name\tScore\nA\t2');
    Object.defineProperty(dt, 'getData', {
      value: (type: string) => type === 'text/plain' ? 'Name\tScore\nA\t2' : '',
    });
    await act(async () => {
      textarea.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
      await Promise.resolve();
    });

    expect(textarea.value).toBe('before\n\n| Name | Score |\n| --- | --- |\n| A | 2 |');
    expect(textarea.selectionStart).toBe(textarea.value.length);
  });
});
