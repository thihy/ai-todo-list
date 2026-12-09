// @vitest-environment happy-dom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@ai-todo/app-ui', () => ({
  IconClose: () => null,
  IconPencil: () => null,
  IconSend: () => null,
}));

import { documentPlugin } from '../../packages/plugin-editor-office/src/renderer/payload';

describe('Office webview stability', () => {
  let host: HTMLDivElement;
  let root: Root;
  let openOffice: ReturnType<typeof vi.fn>;
  let closeOffice: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    openOffice = vi.fn(async () => ({
      ok: true,
      data: { src: 'app://office/sheets.html', partition: 'office-editor' },
    }));
    closeOffice = vi.fn(async () => ({ ok: true, data: true }));
    (window as unknown as {
      todoList: { document: { openOffice: typeof openOffice; closeOffice: typeof closeOffice } };
    }).todoList = {
      document: { openOffice, closeOffice },
    };
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    });
    host.remove();
  });

  it('keeps the same webview when the React host rerenders', async () => {
    const Editor = documentPlugin.Editor;
    const element = (
      <Editor todoId="task-1" fileName="book.xlsx" />
    );

    await act(async () => {
      root.render(element);
      await Promise.resolve();
    });

    const webview = host.querySelector('webview');
    expect(webview).not.toBeNull();
    expect(openOffice).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.render(element);
    });
    expect(host.querySelector('webview')).toBe(webview);

    const toggle = [...host.querySelectorAll('button')]
      .find(button => button.textContent?.includes('标注'));
    expect(toggle).toBeDefined();
    await act(async () => toggle!.click());
    expect(host.querySelector('webview')).toBe(webview);
    expect(openOffice).toHaveBeenCalledTimes(1);
  });

  it('closes the GenOffice session when the last editor unmounts', async () => {
    const Editor = documentPlugin.Editor;
    await act(async () => {
      root.render(<Editor todoId="task-1" fileName="book.xlsx" />);
      await Promise.resolve();
    });
    await act(async () => {
      root.unmount();
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    });
    expect(closeOffice).toHaveBeenCalledTimes(1);
  });
});
