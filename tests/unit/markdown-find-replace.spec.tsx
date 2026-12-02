// @vitest-environment happy-dom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarkdownEditor } from '@ai-todo/documents/renderer';

let root: Root;
let container: HTMLDivElement;
const onSave = vi.fn(async () => undefined);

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

function mountEditor(value: string): void {
  root = createRoot(container);
  act(() => {
    root.render(
      <MarkdownEditor
        docId="doc-1"
        value={value}
        version={1}
        onSave={onSave}
        saving={false}
        error={null}
      />,
    );
  });
}

function query<T extends HTMLElement>(selector: string): T {
  const el = container.querySelector<T>(selector);
  if (!el) throw new Error(`missing element: ${selector}`);
  return el;
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setValue?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('MarkdownEditor find and replace', () => {
  it('opens with the selected text from Ctrl/Cmd+F', async () => {
    mountEditor('foo bar\nfoo');
    const textarea = query<HTMLTextAreaElement>('textarea');
    await act(async () => {
      textarea.focus();
      textarea.setSelectionRange(0, 3);
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
    });
    expect(query<HTMLInputElement>('input[aria-label="查找"]').value).toBe('foo');
  });

  it('navigates matches, replaces the current match, and replaces all matches', async () => {
    mountEditor('foo bar\nfoo');
    await act(async () => {
      query<HTMLButtonElement>('[aria-label="查找和替换"]').click();
    });

    const search = query<HTMLInputElement>('input[aria-label="查找"]');
    const replace = query<HTMLInputElement>('input[aria-label="替换为"]');
    await act(async () => {
      setInputValue(search, 'foo');
      setInputValue(replace, 'note');
    });

    const textarea = query<HTMLTextAreaElement>('textarea');
    await act(async () => {
      query<HTMLButtonElement>('[aria-label="下一个匹配"]').click();
    });
    expect(textarea.selectionStart).toBe(0);
    expect(textarea.selectionEnd).toBe(3);
    expect(query<HTMLElement>('.md-editor__find-count').textContent).toBe('1/2');

    await act(async () => {
      query<HTMLButtonElement>('[aria-label="下一个匹配"]').click();
    });
    expect(textarea.selectionStart).toBe(8);
    expect(textarea.selectionEnd).toBe(11);

    await act(async () => {
      query<HTMLButtonElement>('[aria-label="替换当前匹配"]').click();
    });
    expect(textarea.value).toBe('foo bar\nnote');

    await act(async () => {
      query<HTMLButtonElement>('[aria-label="替换全部匹配"]').click();
    });
    expect(textarea.value).toBe('note bar\nnote');
  });
});
