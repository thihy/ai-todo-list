// DocumentsView — 任务的多文档工作区（schema v21）。顶部一条横向 tab 栏，
// 选中文档的编辑器填满下方空间：
//
//   ┌──────────────────────────────────────────────────────────────┐
//   │ [进展] [文档] [绘图]                       [↻]  [⛶]  [+]     │  ← tab 栏
//   ├──────────────────────────────────────────────────────────────┤
//   │  按 kind 渲染对应编辑器：                                    │
//   │   progress → MarkdownEditor                                │
//   │   note_md   → MarkdownEditor                                │
//   │   drawing   → Excalidraw 编辑器                              │
//   └──────────────────────────────────────────────────────────────┘
//
// tab 列表**从磁盘目录派生**：文档就是文件，标签就是文件名（除了 progress.md
// 固定叫「进展」）。所以用户在应用外丢一个 .md 进来、或删掉一个文件，点一下
// ↻ 就能看到变化 —— 不需要任何 DB 索引去记录「有哪些文档」。
//
// 注意：链接 和 附件 不在这里。它们不是文档文件（记录住在任务的
// todo.json 里，v36 起），属于任务身份区而不是「用户创作内容」。
// 它们在 TodoEditorPane 里有专属 section。

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type AppFocus,
  type DocumentKind,
  type RendererDocumentEditorId,
} from '@ai-todo/contracts';
import {
  IconActivity,
  IconClose,
  IconDoc,
  IconExternal,
  IconFullscreen,
  IconFullscreenExit,
  IconImport,
  IconPlus,
  IconRefresh,
  type DocumentEditorContribution,
  type DocumentEditorRegistry,
  documentPluginAvailable,
  useDocumentPluginController,
  useDocument,
  useDocuments,
  allowDocumentEditorExit,
  registerDocumentEditorExitGuard,
  useAppEvent,
  useFocusSync,
  usePrompt,
} from '@ai-todo/app-ui';
import { MarkdownEditor } from './MarkdownEditor';
import { ImportDocumentsDialog } from './ImportDocumentsDialog';

const KIND_ICON: Record<string, React.FC<{ size?: number }>> = {
  progress: IconActivity,
  note_md: IconDoc,
};

const KIND_LABEL: Record<string, string> = {
  progress: '进展',
  note_md: '文档',
};

const EDITOR_FALLBACK_ICON = IconDoc;

function editorLabel(
  id: string,
  editors: DocumentEditorRegistry,
): string {
  return editors[id]?.label
    ?? KIND_LABEL[id]
    ?? id;
}

/** One local document; drawing references are derived from task + filename. */
type Tab = {
  kind: DocumentKind;
  fileName: string;
  label: string;
  /** Editor-owned opaque reference for formats that need one. */
  fileId: string | null;
  thumb: string | null;
};

/** Includes the active panel. Visited editors beyond this budget are discarded
 *  in LRU order, approximating a browser's frozen background-tab cap. */
const MAX_RETAINED_TAB_PANELS = 3;

function tabId(tab: Tab): string {
  return tab.fileId ? `g:${tab.fileId}` : `d:${tab.fileName}`;
}

/** Delete (×) affordance on a tab. The default progress doc is not removable
 *  (it's the task's primary work surface).
 *
 *  提示语必须点名磁盘上将被删掉的那个文件 —— 既然文件就是文档，只说「删除
 *  「架构_1」？」会让人不确定到底动了什么。 */
function removeTab(
  tab: Tab,
  todoId: string,
  editors: DocumentEditorRegistry,
  after: () => void,
  onError: (message: string) => void,
): void {
  if (tab.kind === 'progress') return;
  if (!window.confirm(`删除「${tab.label}」？\n磁盘上的文件 ${tab.fileName} 会一起删除。`)) return;
  const contribution = editors[tab.kind];
  if (contribution?.remove) {
    void contribution.remove(todoId, {
      todoId,
      fileName: tab.fileName,
      ...(tab.fileId ? { referenceId: tab.fileId } : {}),
    }).then(result => {
      if (!result.ok) { onError(result.message ?? '文档删除失败'); return; }
      after();
    }).catch(cause => onError(String(cause)));
    return;
  }
  void window.todoList.document.remove(todoId, tab.fileName).then(result => {
    if (!result.ok) { onError(result.message ?? '文档删除失败'); return; }
    after();
  }).catch(cause => onError(String(cause)));
}

const DocEditor: React.FC<{
  todoId: string;
  tab: Tab;
  editor?: DocumentEditorContribution;
}> = ({ todoId, tab, editor }) => {
  const { content, version, save, saving, error } = useDocument(todoId, tab.fileName);

  if (tab.kind === 'progress' || tab.kind === 'note_md') {
    return (
      <MarkdownEditor
        docId={tab.fileName}
        todoId={todoId}
        value={content}
        version={version}
        onSave={save}
        saving={saving}
        error={error}
      />
    );
  }
  const Editor = editor?.Editor;
  if (!Editor) {
    return (
      <div className="docs-workspace__empty">
        {editorLabel(tab.kind, {})}编辑器不可用。
      </div>
    );
  }
  return (
    <Suspense fallback={<div className="docs-workspace__empty">正在加载编辑器…</div>}>
      <Editor
        todoId={todoId}
        fileName={tab.fileName}
        {...(editor.editorProps?.(todoId, tab.fileName) ?? {})}
        content={content}
        version={version}
        error={error}
        className={editor.className}
      />
    </Suspense>
  );
};

export const DocumentsView: React.FC<{
  todoId: string;
  /** Task title — included in the focus push so the AI sees it without a
   *  separate todo.get call. Optional; falls back to a generic title. */
  taskTitle?: string | null;
  isGroup?: boolean;
  /** Open the editor fullscreen (hides the task list; AI pane stays). */
  onFullscreen?: () => void;
  fullscreen?: boolean;
  /** Controlled active tab id, lifted to the App so the selection survives
   *  the normal ↔ fullscreen unmount/remount of this component. Optional;
   *  when omitted, DocumentsView falls back to its own internal state. */
  selectedDocId?: string | null;
  onSelectDoc?: ((tabId: string) => void) | null;
  /** Render only this document, without the task's tab bar or document CRUD. */
  singleDocument?: boolean;
  /** Optional drawing/mind-map editors are supplied by the composition root. */
  documentEditors?: DocumentEditorRegistry;
}> = ({
  todoId,
  taskTitle,
  isGroup,
  onFullscreen,
  fullscreen = false,
  selectedDocId,
  onSelectDoc,
  singleDocument = false,
  documentEditors = {},
}) => {
  const { documents, error, refresh, refreshFromDisk, addCreated } = useDocuments(todoId);
  const [createError, setCreateError] = useState<string | null>(null);
  const [diskRevision, setDiskRevision] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const [externalOpenDocuments, setExternalOpenDocuments] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const externalStateOverrides = useRef(new Map<string, boolean>());
  const [documentWindowStatusReady, setDocumentWindowStatusReady] = useState(singleDocument);
  const { node: promptNode } = usePrompt();
  // Controlled vs uncontrolled: when the parent passes selectedDocId + a
  // setter, the parent's state is the source of truth (so fullscreen-mode
  // mount can pick up where normal-mode left off). Without those props we
  // fall back to internal state — backwards-compat for any existing caller
  // that doesn't (yet) wire the lift.
  const isControlled = singleDocument
    ? selectedDocId !== undefined
    : selectedDocId !== undefined && selectedDocId !== null && onSelectDoc != null
      ? true
      : selectedDocId !== undefined && onSelectDoc != null;
  const [internalSelected, setInternalSelected] = useState<string | null>(null);
  const effectiveSelected = isControlled ? selectedDocId : internalSelected;
  const setSelected = useCallback(
    (id: string): void => {
      if (isControlled && onSelectDoc) {
        onSelectDoc(id);
      } else {
        setInternalSelected(id);
      }
    },
    [isControlled, onSelectDoc],
  );
  const [addOpen, setAddOpen] = useState(false);
  const documentPlugins = useDocumentPluginController();
  const plugins = documentPlugins.status;
  const pluginBusy = documentPlugins.pending !== null;

  async function changePlugin(action: 'install' | 'remove', id: string) {
    const editor = Object.values(documentEditors).find(item => item.payloadId === id);
    const label = editor?.label ?? editorLabel(id, documentEditors);
    if (action === 'remove' && !window.confirm(`卸载「${label}」插件？现有文档和历史版本会保留。`)) return;
    setCreateError(null);
    try {
      const result = action === 'install'
        ? await documentPlugins.install(id)
        : await documentPlugins.remove(id);
      if (!result.ok) throw new Error(result.message);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : String(error));
    }
  }
  // Inline tab rename (double-click the label). Works for both document tabs
  // (document.rename) and drawing tabs (drawing.rename).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const editInputRef = useRef<HTMLInputElement>(null);
  const activeTabRef = useRef<HTMLButtonElement>(null);

  // 拼装 tab 列表 —— **完全从目录扫描结果派生**，documents 就是那张权威
  // 清单（progress 第一，其余按标签名排序）。
  //
  // 绘图引用直接由任务 ID 和真实文件名派生，无需登记数据库。
  const tabs: Tab[] = useMemo(() => {
    return documents.map((f) => {
      const contribution = documentEditors[f.kind];
      return {
        kind: f.kind,
        fileName: f.fileName,
        label: isGroup && f.kind === 'progress' ? '概览' : f.label,
        fileId: contribution?.fileId?.(todoId, f.fileName) ?? null,
        thumb: null,
      };
    });
  }, [documents, todoId, isGroup, documentEditors]);

  const selected = tabs.find((t) => tabId(t) === effectiveSelected) ?? null;
  const activeEditor = selected ? documentEditors[selected.kind] : undefined;
  const beforeExit = activeEditor?.beforeExit;
  useEffect(() => {
    if (!beforeExit) return;
    return registerDocumentEditorExitGuard(async () => {
      try {
        const result = await beforeExit();
        if (result.ok) return result.data;
        setCreateError(result.message ?? '无法关闭文档编辑器');
      } catch (cause) {
        setCreateError(String(cause));
      }
      return false;
    });
  }, [beforeExit, todoId, selected?.fileName]);
  const allowEditorTransition = allowDocumentEditorExit;
  const allowTabSwitch = useCallback(
    () => allowDocumentEditorExit({ preserveEditors: true }),
    [],
  );
  const selectedFileName = useRef<string | null>(null);
  const externalDocumentKey = useCallback(
    (fileName: string) => `${todoId}\0${fileName}`,
    [todoId],
  );

  useEffect(() => {
    if (singleDocument) {
      setDocumentWindowStatusReady(true);
      return;
    }
    let alive = true;
    void Promise.all(documents.map(async document => {
      const result = await window.todoList.documentWindow.status({
        todoId,
        fileName: document.fileName,
      });
      return result.ok && result.data.open ? document.fileName : null;
    })).then(opened => {
      if (!alive) return;
      const next = new Set(
        opened
          .filter((fileName): fileName is string => fileName !== null)
          .map(externalDocumentKey),
      );
      // A window can open or close while the initial status probes are in
      // flight. The push event is newer than that probe result, so overlay it
      // before publishing the baseline.
      for (const [key, open] of externalStateOverrides.current) {
        if (open) next.add(key);
        else next.delete(key);
      }
      externalStateOverrides.current.clear();
      setExternalOpenDocuments(next);
      setDocumentWindowStatusReady(true);
    }).catch(() => {
      // A status probe is best-effort; the editor remains available if it fails.
      if (alive) {
        externalStateOverrides.current.clear();
        setDocumentWindowStatusReady(true);
      }
    });
    return () => { alive = false; };
  }, [documents, todoId, externalDocumentKey, singleDocument]);

  useAppEvent('app:document-window-state', state => {
    if (singleDocument || state.todoId !== todoId) return;
    const key = externalDocumentKey(state.fileName);
    externalStateOverrides.current.set(key, state.open);
    setExternalOpenDocuments(previous => {
      const next = new Set(previous);
      if (state.open) next.add(key);
      else next.delete(key);
      return next;
    });
  });

  // Auto-select the progress doc (first, ord 0) when the list loads or the
  // selection is no longer present (e.g. after a delete). Skip the
  // auto-pick when controlled and the parent hasn't picked yet — the
  // parent may intentionally be holding for a re-render; we don't want to
  // race it and write a default back into its state.
  useEffect(() => {
    const exact = tabs.find(tab => tabId(tab) === effectiveSelected);
    if (exact) selectedFileName.current = exact.fileName;
  }, [tabs, effectiveSelected]);
  useEffect(() => {
    if (tabs.length === 0) return;
    if (!effectiveSelected) { setSelected(tabId(tabs[0]!)); return; }
    if (tabs.some(t => tabId(t) === effectiveSelected)) return;
    const requestedFileName = effectiveSelected.startsWith('d:')
      ? effectiveSelected.slice(2)
      : null;
    const requestedTab = requestedFileName
      ? tabs.find(tab => tab.fileName === requestedFileName)
      : undefined;
    if (requestedTab) {
      setSelected(tabId(requestedTab));
      return;
    }
    const remapped = selectedFileName.current
      ? tabs.find(tab => tab.fileName === selectedFileName.current)
      : undefined;
    if (remapped) {
      setSelected(tabId(remapped));
      return;
    }
    // An AI/tool can create and navigate to a file before this mounted task's
    // directory list refreshes. Do not overwrite that intent with the old first
    // tab. Confirm absence from a fresh scan before choosing a fallback.
    let current = true;
    void (async () => {
      const result = await window.todoList.document.refresh(todoId);
      if (!current || !result.ok) return;
      const files = result.data.files;
      const idFor = (file: typeof files[number]) => {
        const reference = documentEditors[file.kind]?.fileId?.(todoId, file.fileName);
        return reference ? `g:${reference}` : `d:${file.fileName}`;
      };
      if (!files.some(file => idFor(file) === effectiveSelected) && files[0]) setSelected(idFor(files[0]));
      await refresh();
    })().catch(() => { /* keep the requested tab; refresh UI reports scan errors */ });
    return () => { current = false; };
  }, [tabs, effectiveSelected, setSelected, todoId, refresh, documentEditors]);

  const refreshAll = useCallback(() => {
    void refresh();
  }, [refresh]);

  // --- inline tab rename (double-click label → input) ---
  const startEdit = useCallback((tab: Tab): void => {
    const id = tabId(tab);
    setEditingId(id);
    setEditDraft(tab.label);
  }, []);

  // Focus + select on entry so typing replaces the old label.
  useEffect(() => {
    if (editingId) {
      editInputRef.current?.focus();
      editInputRef.current?.select();
    }
  }, [editingId]);

  const commitEdit = useCallback(async (): Promise<void> => {
    if (!editingId) return;
    const id = editingId;
    const next = editDraft.trim();
    setEditingId(null);
    if (!next) return;
    const tab = tabs.find((t) => tabId(t) === id);
    if (!tab) return;
    if (next === tab.label) return;
    if (id === effectiveSelected && !await allowEditorTransition()) return;
    const contribution = documentEditors[tab.kind];
    if (contribution?.rename) {
      const res = await contribution.rename(todoId, {
        todoId,
        fileName: tab.fileName,
        ...(tab.fileId ? { referenceId: tab.fileId } : {}),
      }, next);
      if (res.ok) {
        await refresh();
      }
      return;
    }
    // progress.md 名字固定，main 会原样返回旧名 —— 这里跟着刷新即可。
    const res = await window.todoList.document.rename(todoId, tab.fileName, next);
    if (res.ok) await refresh();
  }, [
    editingId,
    editDraft,
    tabs,
    todoId,
    documentEditors,
    refresh,
    effectiveSelected,
    allowEditorTransition,
  ]);

  const cancelEdit = useCallback((): void => {
    setEditingId(null);
  }, []);

  // 新建文档：main 分配不撞名的文件名（文档 → 文档_1 → …），返回的就是
  // 实际落地的那个文件，标签跟着它走。
  const addDocument = useCallback(async (
    kind?: RendererDocumentEditorId,
    title?: string,
  ): Promise<void> => {
    if (!await allowTabSwitch()) return;
    setCreateError(null);
    const contribution = kind ? documentEditors[kind] : undefined;
    const res = contribution?.create
      ? await contribution.create(todoId)
      : await window.todoList.document.create({
          todoId,
          title: title ?? (kind ? contribution?.defaultTitle ?? editorLabel(kind, documentEditors) : '文档'),
          ...(kind ? { kind } : {}),
        });
    if (res.ok) {
      addCreated(res.data);
      const reference = res.data.kind
        ? documentEditors[res.data.kind]?.fileId?.(todoId, res.data.fileName)
        : null;
      setSelected(reference ? `g:${reference}` : `d:${res.data.fileName}`);
      void refresh();
    } else {
      setCreateError(res.message ?? '新增文档失败');
    }
    setAddOpen(false);
  }, [
    todoId,
    documentEditors,
    refresh,
    setSelected,
    addCreated,
    allowTabSwitch,
  ]);

  // Close the add menu on outside click.
  useEffect(() => {
    if (!addOpen) return;
    const onDown = (e: MouseEvent): void => {
      const el = e.target as HTMLElement | null;
      if (!el?.closest('.docs-workspace__add')) setAddOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [addOpen]);

  const activeTabId = selected ? tabId(selected) : null;
  // Keep visited editors alive. Switching tabs is a pure visibility change;
  // without this, every switch tears down Excalidraw/Office/Markdown and pays
  // their full mount cost again. Only tabs that have actually been opened are
  // mounted, and deleting a tab removes it from this set.
  const [mountedTabIds, setMountedTabIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  useEffect(() => {
    const availableIds = new Set(tabs.map(tabId));
    // Editors with beforeExit own resources that must be torn down when leaving
    // them (Office closes its webview session before the tab transition). Keep
    // those editor types in the normal unmount path instead of preserving a
    // dead hidden instance.
    const retainableIds = new Set(
      tabs
        .filter(tab => {
          const editor = documentEditors[tab.kind];
          return !externalOpenDocuments.has(externalDocumentKey(tab.fileName)) &&
            (editor?.retainOnTabSwitch || !editor?.beforeExit);
        })
        .map(tabId),
    );
    setMountedTabIds(previous => {
      const next = new Set<string>();
      for (const id of previous) {
        if (availableIds.has(id) && retainableIds.has(id)) next.add(id);
      }
      if (activeTabId && retainableIds.has(activeTabId)) {
        next.delete(activeTabId);
        next.add(activeTabId);
      }
      while (next.size > MAX_RETAINED_TAB_PANELS) {
        const oldest = next.values().next().value;
        if (oldest === undefined) break;
        next.delete(oldest);
      }
      const previousOrder = [...previous];
      const nextOrder = [...next];
      if (
        nextOrder.length === previousOrder.length
        && nextOrder.every((id, index) => id === previousOrder[index])
      ) {
        return previous;
      }
      return next;
    });
  }, [tabs, activeTabId, documentEditors, externalOpenDocuments, externalDocumentKey]);
  const creatableEditors = Object.values(documentEditors).filter(
    editor => editor.createsDocuments
      && !editor.loading
      && !editor.loadError
      && documentPluginAvailable(plugins, editor.payloadId),
  );
  const importFormats = useMemo(() => [
    {
      id: 'markdown',
      label: 'Markdown',
      extensions: ['.md'],
      icon: 'document' as const,
      mode: 'copy' as const,
    },
    ...Object.values(documentEditors)
      .filter(editor => editor.available)
      .flatMap(editor => editor.importFormats ?? []),
  ], [documentEditors]);
  const importOptions = useMemo(
    () => Object.values(documentEditors)
      .filter(editor => editor.available)
      .flatMap(editor => editor.importOptions ?? []),
    [documentEditors],
  );
  const renderedTabs = tabs.filter(tab => {
    const id = tabId(tab);
    if (singleDocument) return id === activeTabId;
    return id === activeTabId || mountedTabIds.has(id);
  });

  const renderTabPanel = (tab: Tab): React.ReactNode => {
    const id = tabId(tab);
    const isActive = id === activeTabId;
    const editor = documentEditors[tab.kind];
    const openedExternally = !singleDocument &&
      externalOpenDocuments.has(externalDocumentKey(tab.fileName));
    return (
      <div
        key={id}
        className={`docs-workspace__pane${isActive ? ' is-active' : ''}`}
        role="tabpanel"
        aria-hidden={!isActive}
        data-document-tab={id}
      >
        {!singleDocument && !documentWindowStatusReady ? (
          <div className="docs-workspace__empty" role="status">正在检查独立窗口状态…</div>
        ) : openedExternally ? (
          <div className="docs-workspace__empty docs-workspace__detached" role="status">
            <IconExternal size={24} />
            <strong>已在独立窗口打开</strong>
            <span>为避免多个编辑器同时写入，此标签在主窗口中暂停编辑。</span>
            <button
              type="button"
              onClick={() => {
                void window.todoList.documentWindow.open({
                  todoId,
                  fileName: tab.fileName,
                  documentKind: tab.kind,
                  tabId: id,
                });
              }}
            >
              聚焦独立窗口
            </button>
          </div>
        ) : editor && !plugins ? (
          <div className="docs-workspace__empty" role="status">
            正在检查文档插件…
          </div>
        ) : editor && !documentPluginAvailable(plugins, editor.payloadId) ? (
          <div className="docs-workspace__empty">
            <button
              type="button"
              disabled={pluginBusy}
              onClick={() => void changePlugin('install', editor.payloadId)}
            >
              安装{editor.pluginLabel ?? editor.label}插件
            </button>
          </div>
        ) : editor?.loadError ? (
          <div className="docs-workspace__empty" role="alert">
            <div>编辑器加载失败：{editor.loadError}</div>
            <button type="button" onClick={() => void documentPlugins.refresh()}>
              重试加载
            </button>
          </div>
        ) : editor?.loading ? (
          <div className="docs-workspace__empty" role="status">
            正在加载编辑器…
          </div>
        ) : editor?.managesContent && editor.Editor ? (
          <editor.Editor
            key={JSON.stringify([todoId, tab.fileName, diskRevision])}
            todoId={todoId}
            fileName={tab.fileName}
          />
        ) : (
          <DocEditor
            key={`${id}:${diskRevision}`}
            todoId={todoId}
            tab={tab}
            editor={editor}
          />
        )}
      </div>
    );
  };

  useEffect(() => {
    const tab = activeTabRef.current;
    const strip = tab?.parentElement;
    if (!tab || !strip) return;
    const tabBounds = tab.getBoundingClientRect();
    const stripBounds = strip.getBoundingClientRect();
    // Scroll only the tab strip, without moving the task detail pane.
    if (tabBounds.left < stripBounds.left || tabBounds.width > stripBounds.width) {
      strip.scrollLeft += tabBounds.left - stripBounds.left;
    } else if (tabBounds.right > stripBounds.right) {
      strip.scrollLeft += tabBounds.right - stripBounds.right;
    }
  }, [activeTabId, tabs, todoId]);

  // Push the document/drawing focus to main on every tab change so the AI's
  // `app.currentContext` tool knows what's open. We push the most-specific
  // focus we can; App.tsx pushes a broader task-level focus that gets
  // replaced by this one once the user picks a tab.
  const focus: AppFocus | null = useMemo(() => {
    if (!selected) return null;
    const contribution = documentEditors[selected.kind];
    const pluginFocus = contribution?.focus?.({
      todoId,
      fileName: selected.fileName,
      label: selected.label,
      taskTitle: taskTitle ?? null,
      ...(selected.fileId ? { referenceId: selected.fileId } : {}),
    });
    return pluginFocus ?? {
      kind: 'document',
      todoId,
      documentFileName: selected.fileName,
      documentKind: selected.kind,
      documentTitle: selected.label,
      taskTitle: taskTitle ?? null,
    };
  }, [selected, todoId, taskTitle, documentEditors]);
  useFocusSync(focus);

  if (singleDocument) {
    return (
      <div className="docs-workspace docs-workspace--single">
        {error && <div className="docs-workspace__empty" role="alert">{error}</div>}
        {!error && !selected && (
          <div className="docs-workspace__empty" role="status">正在读取文档…</div>
        )}
        {!error && selected && renderedTabs.map(renderTabPanel)}
        {createError && <div className="docs-workspace__empty" role="alert">{createError}</div>}
        {promptNode}
      </div>
    );
  }

  return (
    <div className="docs-workspace docs-workspace--tabs">
      <div className="docs-workspace__tabbar">
        <div className="docs-workspace__tabs" role="tablist">
          {tabs.map((t) => {
            const contribution = documentEditors[t.kind];
            const Icon = contribution?.Icon
              ?? KIND_ICON[t.kind]
              ?? EDITOR_FALLBACK_ICON;
            const id = tabId(t);
            const title = t.label;
            const isEditing = editingId === id;
            return (
              <button
                key={id}
                ref={id === activeTabId ? activeTabRef : undefined}
                type="button"
                role="tab"
                aria-selected={id === effectiveSelected}
                className={`docs-workspace__tab${id === effectiveSelected ? ' is-active' : ''}${isEditing ? ' is-editing' : ''}`}
                onClick={async () => {
                  if (id !== effectiveSelected && await allowTabSwitch()) setSelected(id);
                }}
                onDoubleClick={(e) => { e.stopPropagation(); startEdit(t); }}
                title={title}
              >
                <Icon size={14} />
                {isEditing ? (
                  <input
                    ref={editInputRef}
                    type="text"
                    className="docs-workspace__tab-input"
                    value={editDraft}
                    aria-label="重命名"
                    onChange={(e) => setEditDraft(e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') { e.preventDefault(); void commitEdit(); }
                      else if (e.key === 'Escape') { e.preventDefault(); cancelEdit(); }
                    }}
                    onBlur={() => { void commitEdit(); }}
                  />
                ) : (
                  <span className="docs-workspace__tab-label">{title}</span>
                )}
                {!isEditing && t.kind !== 'progress' && (
                  <span
                    role="button"
                    className="docs-workspace__tab-close"
                    aria-label="删除"
                    onClick={async (e) => {
                      e.stopPropagation();
                      if (id === effectiveSelected && !await allowEditorTransition()) return;
                      removeTab(
                        t,
                        todoId,
                        documentEditors,
                        refreshAll,
                        setCreateError,
                      );
                    }}
                  >
                    <IconClose size={12} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="docs-workspace__add">
          <button type="button" className="docs-workspace__add-btn" onClick={async () => {
            if (await allowEditorTransition()) setImportOpen(true);
          }}
            title="导入本地文档" aria-label="导入文档"><IconImport size={16} /></button>
          {/* 重新扫描目录。文档就是文件，用户在应用外丢进来的 .md / 删掉
              的文件不会触发任何 IPC 广播 —— 这个按钮清掉 main 的扫描缓存
              后重读，变化就显出来了。放在 tab 栏右侧、全屏按钮之前。 */}
          <button
            type="button"
            className="docs-workspace__add-btn"
            onClick={() => { void (async () => {
              if (!await allowEditorTransition()) return;
              await refreshFromDisk();
              setDiskRevision((value) => value + 1);
            })(); }}
            title="重新读取本地目录和文档内容"
            aria-label="重新扫描目录"
          >
            <IconRefresh size={16} />
          </button>
          {selected && (
            <button
              type="button"
              className="docs-workspace__add-btn"
              onClick={() => {
                void (async () => {
                  if (!await allowEditorTransition()) return;
                  const result = await window.todoList.documentWindow.open({
                    todoId,
                    fileName: selected.fileName,
                    documentKind: selected.kind,
                    tabId: tabId(selected),
                  });
                  if (!result.ok) setCreateError(result.message ?? '无法打开独立文档窗口');
                })().catch(error => setCreateError(String(error)));
              }}
              title="在独立窗口中打开"
              aria-label="在独立窗口中打开"
            >
              <IconExternal size={16} />
            </button>
          )}
          {selected && onFullscreen && (
            <button
              type="button"
              className="docs-workspace__add-btn"
              onClick={async () => {
                if (fullscreen || await allowTabSwitch()) onFullscreen();
              }}
              title={fullscreen ? '退出全屏' : '全屏编辑'}
              aria-label={fullscreen ? '退出全屏' : '全屏编辑'}
            >
              {fullscreen ? <IconFullscreenExit size={16} /> : <IconFullscreen size={16} />}
            </button>
          )}
          <button
            type="button"
            className="docs-workspace__add-btn"
            onClick={() => setAddOpen((v) => !v)}
            title="新增文档"
            aria-label="新增文档"
          >
            <IconPlus size={16} />
          </button>
          {addOpen && (
            <div className="docs-workspace__add-menu">
              <button type="button" onClick={() => void addDocument()}>
                <IconDoc size={14} /> Markdown文档
              </button>
              {creatableEditors.map(editor => {
                const EditorIcon = editor.Icon ?? EDITOR_FALLBACK_ICON;
                return (
                  <button
                    key={editor.id}
                    type="button"
                    onClick={() => void addDocument(editor.documentKinds[0])}
                  >
                    <EditorIcon size={14} /> {editor.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {(error || createError || documentPlugins.error) && (
        <div role="alert">文档操作失败：{
          createError ?? documentPlugins.error ?? error
        }</div>
      )}
      <div className="docs-workspace__editor">
        {renderedTabs.map(renderTabPanel)}
        {!selected && (
          <div className="docs-workspace__empty">选择上方标签开始编辑</div>
        )}
      </div>
      {promptNode}
      {importOpen && <ImportDocumentsDialog
        todoId={todoId}
        formats={importFormats}
        importOptions={importOptions}
        onClose={() => setImportOpen(false)}
        onImported={async files => {
          await refreshFromDisk();
          setDiskRevision(n => n + 1);
          const firstPluginFile = files.find(file => !!documentEditors[file.kind]);
          if (firstPluginFile) {
            const reference = documentEditors[firstPluginFile.kind]?.fileId?.(
              todoId,
              firstPluginFile.fileName,
            );
            setSelected(
              reference
                ? `g:${reference}`
                : `d:${firstPluginFile.fileName}`,
            );
          }
        }}
      />}
    </div>
  );
};
