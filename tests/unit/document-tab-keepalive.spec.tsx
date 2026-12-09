// @vitest-environment happy-dom

import React, { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskFileEntry } from '@ai-todo/contracts';

const harness = vi.hoisted(() => ({
  documents: [] as TaskFileEntry[],
  mounts: [] as string[],
  unmounts: [] as string[],
}));

vi.mock('@ai-todo/app-ui', () => {
  const Icon = () => null;
  return {
    IconActivity: Icon,
    IconClose: Icon,
    IconDoc: Icon,
    IconFullscreen: Icon,
    IconFullscreenExit: Icon,
    IconImport: Icon,
    IconPlus: Icon,
    IconRefresh: Icon,
    documentPluginAvailable: () => true,
    useDocumentPluginController: () => ({
      status: {},
      pending: null,
      error: null,
      refresh: vi.fn(async () => ({ ok: true })),
      install: vi.fn(async () => ({ ok: true })),
      remove: vi.fn(async () => ({ ok: true })),
    }),
    useDocuments: () => ({
      documents: harness.documents,
      error: null,
      refresh: vi.fn(async () => undefined),
      refreshFromDisk: vi.fn(async () => undefined),
      addCreated: vi.fn(),
    }),
    useDocument: () => ({
      content: '',
      version: 1,
      save: vi.fn(async () => undefined),
      saving: false,
      error: null,
    }),
    allowDocumentEditorExit: async () => true,
    registerDocumentEditorExitGuard: () => () => undefined,
    useFocusSync: () => undefined,
    usePrompt: () => ({ node: null }),
  };
});

import { DocumentsView } from '@ai-todo/documents/renderer';

const TestEditor = ({ fileName }: { todoId: string; fileName?: string }) => {
  useEffect(() => {
    const name = fileName ?? '';
    harness.mounts.push(name);
    return () => {
      harness.unmounts.push(name);
    };
  }, [fileName]);
  return <div data-testid={`editor-${fileName}`}>{fileName}</div>;
};

const documentEditors = {
  drawing: {
    id: 'drawing',
    payloadId: 'drawing',
    label: '绘图',
    documentKinds: ['drawing'],
    fileExtensions: ['.excalidraw'],
    defaultTitle: '绘图',
    createsDocuments: true,
    available: true,
    loading: false,
    managesContent: true,
    Editor: TestEditor,
  },
} as const;

function file(fileName: string): TaskFileEntry {
  return {
    fileName,
    label: fileName.replace(/\.excalidraw$/, ''),
    kind: 'drawing',
    sizeBytes: 0,
    mtimeMs: 0,
  };
}

describe('DocumentsView tab keep-alive', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    harness.documents = [file('A.excalidraw'), file('B.excalidraw')];
    harness.mounts = [];
    harness.unmounts = [];
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  function render(selectedDocId: string): void {
    root.render(
      <DocumentsView
        todoId="task-1"
        taskTitle="任务"
        isGroup={false}
        onFullscreen={vi.fn()}
        selectedDocId={selectedDocId}
        onSelectDoc={vi.fn()}
        documentEditors={documentEditors}
      />,
    );
  }

  it('keeps visited editors mounted while switching tabs', async () => {
    await act(async () => render('d:A.excalidraw'));
    await act(async () => render('d:B.excalidraw'));

    expect(harness.mounts).toEqual(['A.excalidraw', 'B.excalidraw']);
    expect(harness.unmounts).toEqual([]);
    expect(
      host.querySelector('[data-document-tab="d:A.excalidraw"]')?.getAttribute('aria-hidden'),
    ).toBe('true');
    expect(
      host.querySelector('[data-document-tab="d:B.excalidraw"]')?.getAttribute('aria-hidden'),
    ).toBe('false');

    await act(async () => render('d:A.excalidraw'));
    expect(harness.mounts).toEqual(['A.excalidraw', 'B.excalidraw']);
  });

  it('unmounts an editor only after its document disappears', async () => {
    await act(async () => render('d:A.excalidraw'));
    await act(async () => render('d:B.excalidraw'));

    harness.documents = [file('A.excalidraw')];
    await act(async () => render('d:A.excalidraw'));

    expect(harness.unmounts).toEqual(['B.excalidraw']);
    expect(host.querySelector('[data-document-tab="d:B.excalidraw"]')).toBeNull();
  });
});
