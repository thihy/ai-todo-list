// @vitest-environment happy-dom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@ai-todo/app-ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ai-todo/app-ui')>();
  return {
    ...actual,
    MarkdownText: ({ text }: { text: string }) => (
      React.createElement('div', { 'data-testid': 'preview' }, text)
    ),
  };
});

import { MarkdownEditor } from '@ai-todo/documents/renderer';

let root: Root;
let container: HTMLDivElement;
let attachBlob: ReturnType<typeof vi.fn>;
let inboxRead: ReturnType<typeof vi.fn>;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  try { localStorage.removeItem('todo-list.mdView'); } catch { /* noop */ }
  attachBlob = vi.fn();
  inboxRead = vi.fn();
  (window as unknown as {
    todoList: {
      inbox: { attachBlob: typeof attachBlob; read: typeof inboxRead };
    };
  }).todoList = { inbox: { attachBlob, read: inboxRead } };
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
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

function getTextarea(): HTMLTextAreaElement {
  const el = container.querySelector('textarea');
  if (!el) throw new Error('textarea not found');
  return el;
}

function dispatchDrop(file: File): Event {
  const event = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', {
    value: { files: [file] },
  });
  return event;
}

describe('MarkdownEditor image drop', () => {
  it('uploads dropped images and replaces the placeholder with an attachment reference', async () => {
    let resolveUpload!: (value: { ok: true; data: { id: string } }) => void;
    attachBlob.mockImplementation(
      () => new Promise((resolve) => { resolveUpload = resolve; }),
    );

    mountEditor('before', 'todo-drop');
    const textarea = getTextarea();
    textarea.focus();
    textarea.setSelectionRange(6, 6);

    const file = new File(['x'], 'shot.png', { type: 'image/png' });
    const drop = dispatchDrop(file);
    await act(async () => {
      textarea.dispatchEvent(drop);
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(drop.defaultPrevented).toBe(true);
    for (let i = 0; i < 50; i++) {
      if (attachBlob.mock.calls.length > 0) break;
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    }
    expect(attachBlob).toHaveBeenCalledOnce();
    expect(attachBlob.mock.calls[0]![0]).toMatchObject({
      todoId: 'todo-drop',
      mime: 'image/png',
    });
    const filename = attachBlob.mock.calls[0]![0]!.filename as string;
    expect(filename).toMatch(/^dropped-\d{8}-\d{6}-1$/);
    expect(textarea.value).toContain(`![${filename}](attachment://pending/`);

    await act(async () => {
      resolveUpload({ ok: true, data: { id: 'att-drop' } });
      await new Promise((r) => setTimeout(r, 0));
      await new Promise((r) => setTimeout(r, 0));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(textarea.value).toContain(`![${filename}](attachment://att-drop)`);
  });

  it('ignores drops without image files', async () => {
    mountEditor('hi ', 'todo-drop');
    const textarea = getTextarea();
    const drop = dispatchDrop(new File(['x'], 'note.txt', { type: 'text/plain' }));
    await act(async () => {
      textarea.dispatchEvent(drop);
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(drop.defaultPrevented).toBe(false);
    expect(attachBlob).not.toHaveBeenCalled();
    expect(textarea.value).toBe('hi ');
  });
});
