// @vitest-environment happy-dom

import React, { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskFileEntry } from '@ai-todo/contracts';
import type { DocumentEditorRegistry } from '@ai-todo/app-ui';

const harness = vi.hoisted(() => ({
  documents: [] as TaskFileEntry[],
  mounts: [] as string[],
  unmounts: [] as string[],
  externalOpen: [] as string[],
  statusGate: null as Promise<void> | null,
  externalEvent: null as ((state: {
    todoId: string;
    fileName: string;
    open: boolean;
  }) => void) | null,
}));

vi.mock('@ai-todo/app-ui', () => {
  const Icon = () => null;
  return {
    IconActivity: Icon,
    IconClose: Icon,
    IconDoc: Icon,
    IconExternal: Icon,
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
    useAppEvent: (
      _event: string,
      callback: (state: { todoId: string; fileName: string; open: boolean }) => void,
    ) => {
      harness.externalEvent = callback;
    },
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

function file(fileName: string, kind = 'drawing'): TaskFileEntry {
  return {
    fileName,
    label: fileName.replace(/\.excalidraw$/, ''),
    kind,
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
    harness.externalOpen = [];
    harness.statusGate = null;
    harness.externalEvent = null;
    (window as unknown as {
      todoList: { documentWindow: { status: () => Promise<unknown> } };
    }).todoList = {
      documentWindow: {
        status: async (request: { fileName: string }) => ({
          ...(harness.statusGate ? await harness.statusGate.then(() => ({ ok: true })) : { ok: true }),
          data: { open: harness.externalOpen.includes(request.fileName) },
        }),
      },
    };
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    delete (window as { todoList?: unknown }).todoList;
  });

  function render(
    selectedDocId: string,
    editors: DocumentEditorRegistry = documentEditors,
    singleDocument = false,
  ): void {
    root.render(
      <DocumentsView
        todoId="task-1"
        taskTitle="任务"
        isGroup={false}
        onFullscreen={vi.fn()}
        selectedDocId={selectedDocId}
        onSelectDoc={vi.fn()}
        documentEditors={editors}
        singleDocument={singleDocument}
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

  it('discards the least recently used editor beyond the retention budget', async () => {
    harness.documents = [
      file('A.excalidraw'),
      file('B.excalidraw'),
      file('C.excalidraw'),
      file('D.excalidraw'),
    ];

    await act(async () => render('d:A.excalidraw'));
    await act(async () => render('d:B.excalidraw'));
    await act(async () => render('d:C.excalidraw'));
    await act(async () => render('d:D.excalidraw'));

    expect(harness.mounts).toEqual([
      'A.excalidraw',
      'B.excalidraw',
      'C.excalidraw',
      'D.excalidraw',
    ]);
    expect(harness.unmounts).toEqual(['A.excalidraw']);
    expect(host.querySelector('[data-document-tab="d:B.excalidraw"]')).not.toBeNull();
    expect(host.querySelector('[data-document-tab="d:C.excalidraw"]')).not.toBeNull();
    expect(host.querySelector('[data-document-tab="d:D.excalidraw"]')).not.toBeNull();
  });

  it('does not retain editors that require exit cleanup', async () => {
    const editors: DocumentEditorRegistry = {
      ...documentEditors,
      office: {
        id: 'office',
        payloadId: 'office',
        label: 'Office',
        documentKinds: ['office'],
        fileExtensions: ['.docx'],
        defaultTitle: '文档',
        createsDocuments: true,
        available: true,
        loading: false,
        managesContent: true,
        beforeExit: async () => ({ ok: true, data: true }),
        Editor: TestEditor,
      },
    };
    harness.documents = [file('A.excalidraw'), file('O.docx', 'office')];

    await act(async () => render('d:A.excalidraw', editors));
    await act(async () => render('d:O.docx', editors));
    await act(async () => render('d:A.excalidraw', editors));

    expect(harness.unmounts).toEqual(['O.docx']);
    expect(host.querySelector('[data-document-tab="d:O.docx"]')).toBeNull();
  });

  it('retains editors explicitly marked safe for tab switching', async () => {
    const editors: DocumentEditorRegistry = {
      ...documentEditors,
      office: {
        id: 'office',
        payloadId: 'office',
        label: 'Office',
        documentKinds: ['office'],
        fileExtensions: ['.docx'],
        defaultTitle: '文档',
        createsDocuments: true,
        available: true,
        loading: false,
        managesContent: true,
        retainOnTabSwitch: true,
        beforeExit: async () => ({ ok: true, data: true }),
        Editor: TestEditor,
      },
    };
    harness.documents = [file('A.excalidraw'), file('O.docx', 'office')];

    await act(async () => render('d:A.excalidraw', editors));
    await act(async () => render('d:O.docx', editors));
    await act(async () => render('d:A.excalidraw', editors));

    expect(harness.unmounts).toEqual([]);
    expect(host.querySelector('[data-document-tab="d:O.docx"]')).not.toBeNull();
  });

  it('renders one document and no tab bar in standalone mode', async () => {
    harness.documents = [file('A.excalidraw'), file('B.excalidraw')];
    await act(async () => render('d:B.excalidraw', documentEditors, true));

    expect(host.querySelector('[role="tablist"]')).toBeNull();
    expect(host.querySelector('[data-document-tab="d:A.excalidraw"]')).toBeNull();
    expect(host.querySelector('[data-document-tab="d:B.excalidraw"]')).not.toBeNull();
    expect(harness.mounts).toEqual(['B.excalidraw']);
  });

  it('replaces the main editor with a detached-window notice', async () => {
    harness.externalOpen = ['A.excalidraw'];

    await act(async () => render('d:A.excalidraw'));

    expect(harness.mounts).toEqual([]);
    expect(host.textContent).toContain('已在独立窗口打开');
    expect(host.textContent).toContain('聚焦独立窗口');
  });

  it('keeps a window-state event that arrives while status probes are pending', async () => {
    let releaseStatus!: () => void;
    harness.statusGate = new Promise<void>(resolve => {
      releaseStatus = resolve;
    });

    await act(async () => render('d:A.excalidraw'));
    expect(host.textContent).toContain('正在检查独立窗口状态');

    act(() => {
      harness.externalOpen = ['A.excalidraw'];
      harness.externalEvent?.({
        todoId: 'task-1',
        fileName: 'A.excalidraw',
        open: true,
      });
    });

    await act(async () => {
      releaseStatus();
      await harness.statusGate;
    });

    expect(host.textContent).toContain('已在独立窗口打开');
    expect(harness.mounts).toEqual([]);
  });
});
