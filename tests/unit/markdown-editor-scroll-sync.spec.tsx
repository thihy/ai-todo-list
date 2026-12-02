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

describe('MarkdownEditor split scroll sync', () => {
  it('maps editor scroll position onto the preview', async () => {
    root = createRoot(container);
    act(() => {
      root.render(
        <MarkdownEditor
          docId="doc-1"
          value={'# Title\n\n' + Array.from({ length: 60 }, (_, i) => `Line ${i + 1}`).join('\n\n')}
          version={1}
          onSave={async () => undefined}
          saving={false}
          error={null}
        />,
      );
    });

    const textarea = container.querySelector<HTMLTextAreaElement>('textarea')!;
    const preview = container.querySelector<HTMLDivElement>('.md-preview')!;
    Object.defineProperty(textarea, 'scrollHeight', { value: 800, configurable: true });
    Object.defineProperty(textarea, 'clientHeight', { value: 400, configurable: true });
    textarea.scrollTop = 200;
    Object.defineProperty(preview, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(preview, 'clientHeight', { value: 500, configurable: true });

    await act(async () => {
      textarea.dispatchEvent(new Event('scroll', { bubbles: true }));
      await Promise.resolve();
    });
    expect(preview.scrollTop).toBeCloseTo(250);
  });

  it('maps preview scroll position back onto the editor', async () => {
    root = createRoot(container);
    act(() => {
      root.render(
        <MarkdownEditor
          docId="doc-1"
          value={'# Title\n\n' + Array.from({ length: 60 }, (_, i) => `Line ${i + 1}`).join('\n\n')}
          version={1}
          onSave={async () => undefined}
          saving={false}
          error={null}
        />,
      );
    });

    const textarea = container.querySelector<HTMLTextAreaElement>('textarea')!;
    const preview = container.querySelector<HTMLDivElement>('.md-preview')!;
    Object.defineProperty(textarea, 'scrollHeight', { value: 800, configurable: true });
    Object.defineProperty(textarea, 'clientHeight', { value: 400, configurable: true });
    Object.defineProperty(preview, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(preview, 'clientHeight', { value: 500, configurable: true });
    preview.scrollTop = 200;

    await act(async () => {
      preview.dispatchEvent(new Event('scroll', { bubbles: true }));
      await Promise.resolve();
    });
    expect(textarea.scrollTop).toBeCloseTo(160);
  });
});
