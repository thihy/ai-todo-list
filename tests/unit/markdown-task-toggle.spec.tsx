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
  try { localStorage.setItem('todo-list.mdView', 'split'); } catch { /* noop */ }
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  try { localStorage.removeItem('todo-list.mdView'); } catch { /* noop */ }
});

function getTextarea(): HTMLTextAreaElement {
  const el = container.querySelector('textarea');
  if (!el) throw new Error('textarea not found');
  return el;
}

describe('MarkdownEditor task checkbox', () => {
  it('updates the markdown source when a preview checkbox is clicked', async () => {
    root = createRoot(container);
    act(() => {
      root.render(
        <MarkdownEditor
          docId="doc-1"
          value={'- [ ] aaaa\n- [x] bbbb'}
          version={1}
          onSave={async () => undefined}
          saving={false}
          error={null}
        />,
      );
    });

    const checkboxes = () => [...container.querySelectorAll<HTMLInputElement>('.md-preview input[type="checkbox"]')];
    expect(checkboxes()).toHaveLength(2);
    expect(checkboxes()[0]!.disabled).toBe(false);
    await act(async () => { checkboxes()[0]!.click(); });
    expect(getTextarea().value).toBe('- [x] aaaa\n- [x] bbbb');

    await act(async () => { checkboxes()[1]!.click(); });
    expect(getTextarea().value).toBe('- [x] aaaa\n- [ ] bbbb');
  });
});
