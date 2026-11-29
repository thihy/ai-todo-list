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

function OfficeDocumentView({ todoId, fileName }: { todoId: string; fileName: string }) {
  const [guest, setGuest] = useState<{ src: string; partition: string }>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let active = true;
    void window.todoList.document.openOffice(todoId, fileName).then(result => {
      if (!active) return;
      if (result.ok) setGuest(result.data);
      else setError(result.message ?? '无法打开 Office 文档');
    }).catch(cause => { if (active) setError(String(cause)); });
    return () => { active = false; };
  }, [todoId, fileName]);

  if (error) return <div className="docs-workspace__empty" role="alert">{error}</div>;
  if (!guest) return <div className="docs-workspace__empty" role="status">正在加载 Office 编辑器…</div>;
  return React.createElement('webview', {
    ...guest,
    className: 'docs-workspace__office',
    'aria-label': 'Office 编辑器',
  });
}

export const DocumentsView: React.FC<{
  todoId: string;
  /** Task title — included in the focus push so the AI sees it without a
   *  separate todo.get call. Optional; falls back to a generic title. */
  taskTitle?: string | null;
  isGroup?: boolean;
  /** Open the editor fullscreen (hides the task list; AI pane stays). */
  onFullscreen?: () => void;
  /** Controlled active tab id, lifted to the App so the selection survives
   *  the normal ↔ fullscreen unmount/remount of this component. Optional;
   *  when omitted, DocumentsView falls back to its own internal state. */
  selectedDocId?: string | null;
  onSelectDoc?: ((tabId: string) => void) | null;
  /** Optional drawing/mind-map editors are supplied by the composition root. */
  documentEditors?: DocumentEditorRegistry;
}> = ({
  todoId,
  taskTitle,
  isGroup,
  onFullscreen,
  selectedDocId,
  onSelectDoc,
  documentEditors = {},
}) => {
  const { documents, error, refresh, refreshFromDisk, addCreated } = useDocuments(todoId);
  const [createError, setCreateError] = useState<string | null>(null);
  const [diskRevision, setDiskRevision] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const { node: promptNode } = usePrompt();
  // Controlled vs uncontrolled: when the parent passes selectedDocId + a
  // setter, the parent's state is the source of truth (so fullscreen-mode
  // mount can pick up where normal-mode left off). Without those props we
  // fall back to internal state — backwards-compat for any existing caller
  // that doesn't (yet) wire the lift.
  const isControlled = selectedDocId !== undefined && selectedDocId !== null && onSelectDoc != null
    ? true
    : selectedDocId !== undefined && onSelectDoc != null;
  const [internalSelected, setInternalSelected] = useState<string | null>(null);
  const effectiveSelected = isControlled ? selectedDocId : internalSelected;
  const allowOfficeTransition = useCallback(async () => {
    if (!effectiveSelected || !/\.(docx|xlsx|pptx)$/i.test(effectiveSelected)) return true;
    try {
      const result = await window.todoList.document.closeOffice();
      if (result.ok) return result.data;
      setCreateError(result.message ?? '无法关闭 Office 编辑器');
    } catch (cause) {
      setCreateError(String(cause));
    }
    return false;
  }, [effectiveSelected]);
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

  const tabId = (t: Tab): string => (t.fileId ? `g:${t.fileId}` : `d:${t.fileName}`);
  const selectedFileName = useRef<string | null>(null);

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
    if (id === effectiveSelected && !await allowOfficeTransition()) return;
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
    allowOfficeTransition,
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
    if (!await allowOfficeTransition()) return;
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
    allowOfficeTransition,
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

  const selected = tabs.find((t) => tabId(t) === effectiveSelected) ?? null;
  const isOffice = selected && ['docx', 'xlsx', 'pptx'].includes(selected.kind);
  const [officeExpanded, setOfficeExpanded] = useState(false);
  useEffect(() => {
    if (!officeExpanded) return;
    const exitOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOfficeExpanded(false);
    };
    window.addEventListener('keydown', exitOnEscape);
    return () => window.removeEventListener('keydown', exitOnEscape);
  }, [officeExpanded]);
  const activeTabId = selected ? tabId(selected) : null;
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

  return (
    <div className={`docs-workspace docs-workspace--tabs${officeExpanded ? ' docs-workspace--office-expanded' : ''}`}>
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
                  if (id !== effectiveSelected && await allowOfficeTransition()) setSelected(id);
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
                      if (id === effectiveSelected && !await allowOfficeTransition()) return;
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
            if (await allowOfficeTransition()) setImportOpen(true);
          }}
            title="导入本地文档" aria-label="导入文档"><IconImport size={16} /></button>
          {/* 重新扫描目录。文档就是文件，用户在应用外丢进来的 .md / 删掉
              的文件不会触发任何 IPC 广播 —— 这个按钮清掉 main 的扫描缓存
              后重读，变化就显出来了。放在 tab 栏右侧、全屏按钮之前。 */}
          <button
            type="button"
            className="docs-workspace__add-btn"
            onClick={() => { void (async () => {
              if (!await allowOfficeTransition()) return;
              await refreshFromDisk();
              setDiskRevision((value) => value + 1);
            })(); }}
            title="重新读取本地目录和文档内容"
            aria-label="重新扫描目录"
          >
            <IconRefresh size={16} />
          </button>
          {selected && (onFullscreen || officeExpanded) && (
            <button
              type="button"
              className="docs-workspace__add-btn"
              onClick={() => {
                if (officeExpanded || isOffice) setOfficeExpanded(!officeExpanded);
                else onFullscreen?.();
              }}
              title={officeExpanded ? '退出全屏' : '全屏编辑'}
              aria-label={officeExpanded ? '退出全屏' : '全屏编辑'}
            >
              {officeExpanded ? <IconFullscreenExit size={16} /> : <IconFullscreen size={16} />}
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
              {plugins?.editors.office && [
                ['docx', 'Word', 'Word 文档'],
                ['xlsx', 'Excel', 'Excel 工作簿'],
                ['pptx', 'PPT', 'PowerPoint 演示文稿'],
              ].map(([kind, label, title]) => (
                <button key={kind} type="button" onClick={() => void addDocument(kind, title)}>
                  <IconDoc size={14} /> {label}
                </button>
              ))}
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
        {selected && isOffice ? (
          plugins?.editors.office
            ? <OfficeDocumentView key={`${todoId}:${selected.fileName}:${diskRevision}`} todoId={todoId} fileName={selected.fileName} />
            : <div className="docs-workspace__empty">
                <button type="button" disabled={pluginBusy || !plugins} onClick={() => void changePlugin('install', 'office')}>
                  安装 Office 插件
                </button>
              </div>
        ) : selected && documentEditors[selected.kind] && !plugins ? (
          <div className="docs-workspace__empty" role="status">正在检查文档插件…</div>
        ) : selected
          && documentEditors[selected.kind]
          && !documentPluginAvailable(
            plugins,
            documentEditors[selected.kind]!.payloadId,
          ) ? (
          <div className="docs-workspace__empty">
            <button type="button" disabled={pluginBusy}
              onClick={() => void changePlugin(
                'install',
                documentEditors[selected.kind]!.payloadId,
              )}>
              安装{documentEditors[selected.kind]!.label}插件
            </button>
          </div>
        ) : selected && documentEditors[selected.kind]?.loadError ? (
          <div className="docs-workspace__empty" role="alert">
            <div>编辑器加载失败：{documentEditors[selected.kind]!.loadError}</div>
            <button type="button" onClick={() => void documentPlugins.refresh()}>
              重试加载
            </button>
          </div>
        ) : selected && documentEditors[selected.kind]?.loading ? (
          <div className="docs-workspace__empty" role="status">正在加载编辑器…</div>
        ) : selected ? (
          <DocEditor
            key={`${selected.fileName}:${diskRevision}`}
            todoId={todoId}
            tab={selected}
            editor={documentEditors[selected.kind]}
          />
        ) : (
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
