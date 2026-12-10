import { useEffect, useId, useRef, useState } from 'react';
import type MindMap from 'simple-mind-map';
import type { MindMapCanvasNode, MindMapNode } from 'simple-mind-map';
import type { MindMapAppearanceProposal, MindMapAssistantMode, MindMapProposal, MindMapSuggestion } from '@ai-todo/contracts';
import type { DocumentVersionPanelContribution } from '@ai-todo/app-ui';
import { applyMindMapEdits, canReorderMindMapChildren, findMindMapTopic } from './mind-map-ai-edits.js';
import { MindMapAssistant } from './MindMapAssistant.js';
import { VersionMindMapPreview } from './VersionMindMapPreview.js';
import {
  IconDownload, IconFullscreenExit, IconLink, IconLinkOff, IconListUl, IconMinus, IconPalette, IconPlus, IconRedo, IconSave, IconSearch,
  IconTrash, IconUndo, IconMindMapBoundary, IconMindMapNote, IconMindMapSummary, IconSparkle,
} from '@ai-todo/app-ui';
import { MindMapStylePanel } from './MindMapStylePanel.js';
import { MindMapElementForm, type MindMapElementSelection } from './MindMapElementForm.js';
import { MindMapFindPanel, MindMapTopicDetailsForm } from './MindMapTopicPanels.js';
import { MindMapOutliner } from './MindMapOutliner.js';
import { performMindMapOutlineAction, renameMindMapOutlineTopic } from './mind-map-outline-actions.js';
import { exportMindMap, type MindMapExportFormat } from './mind-map-export.js';
import { indexMindMapTopics, type MindMapTopicDetails } from './mind-map-topics.js';
import { installMindMapLinkInteraction } from './mind-map-link-interaction.js';
import { disableEngineAnnotationTextEditors, loadMindMapEngine } from './engine.js';
import { installMindMapSiblingShortcut } from './mind-map-sibling.js';
import { MindMapNavigator } from './MindMapNavigator.js';
import { readRelationshipStyle, toRelationshipStyle } from './mind-map-elements.js';
import {
  applyMindMapNodeStyle, decodeMindMap, defaultMindMapAppearance, encodeMindMap,
  mindMapLayouts, mindMapRainbowLines, mindMapThemeConfig, mindMapThemes, type MindMapAppearance, type MindMapNodeStyle, type MindMapStyleScope,
} from './mind-map-node.js';
import './mind-map-editor.css';

export interface MindMapEditorProps {
  DocumentVersions: React.ComponentType<{
    todoId: string;
    fileName: string;
    beforeCreate: () => Promise<string>;
    readDraftContent: () => string | undefined;
    onRestored: (content: string, version: number) => void;
    versionPreview: typeof MindMapVersionPreview;
    versionPanel?: DocumentVersionPanelContribution;
  }>;
  todoId: string;
  fileName: string;
  content: string;
  version: number | null;
  error: string | null;
  versionPanel?: DocumentVersionPanelContribution;
}

function mindMapOutline(root: MindMapNode, withIds: boolean, prefix = ''): string {
  let result = prefix;
  function visit(node: MindMapNode, depth: number) {
    if (result.length >= 12000) return;
    const identity = withIds ? `[${node.data.uid ?? ''}]${canReorderMindMapChildren(node) ? '' : ' keep-order'} ` : '';
    result += '  '.repeat(Math.min(depth, 24)) + '- ' + identity + node.data.text.replace(/\s+/g, ' ').slice(0, 240) + '\n';
    for (const child of node.children) {
      if (result.length >= 12000) break;
      visit(child, depth + 1);
    }
  }
  visit(root, 0);
  return result.slice(0, 12000);
}

function MindMapVersionPreview({ content, available, label }: { content: string; available: boolean; label: string }) {
  return <VersionMindMapPreview content={available ? content : null} label={label} />;
}

export function MindMapEditor({
  todoId,
  fileName,
  content,
  version,
  error,
  versionPanel,
  DocumentVersions,
}: MindMapEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<MindMap | null>(null);
  const baseline = useRef<{ content: string; body: string; version: number } | null>(null);
  const seenDiskVersion = useRef<number | null>(null);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const exportMenu = useRef<HTMLDetailsElement>(null);
  const exportTrigger = useRef<HTMLElement>(null);
  const [styleOpen, setStyleOpen] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const stylePanelId = useId();
  const appearanceRef = useRef(defaultMindMapAppearance);
  const [appearance, setAppearance] = useState(defaultMindMapAppearance);
  const [activeNode, setActiveNode] = useState<MindMapCanvasNode | null>(null);
  const [canEditHierarchy, setCanEditHierarchy] = useState(false);
  const [navigatorOpen, setNavigatorOpen] = useState(false);
  const [hasGroupingSelection, setHasGroupingSelection] = useState(false);
  const pendingSource = useRef<string | undefined>(undefined);
  const [pickingTarget, setPickingTarget] = useState(false);
  const [element, setElement] = useState<MindMapElementSelection & { id: number }>();
  const [findOpen, setFindOpen] = useState(false);
  const [topicDetails, setTopicDetails] = useState<(MindMapTopicDetails & { uid: string; title: string })>();
  const [assistant, setAssistant] = useState<{ uid: string; title: string; requestId?: string;
    preview?: { proposal: MindMapProposal; changes: string[] } }>();
  const assistantBase = useRef<{ body: string; revision: number } | undefined>(undefined);
  const chatContext = useRef<{ token: string; uid: string; body: string; revision: number } | undefined>(undefined);
  const [appearanceCheckpoint, setAppearanceCheckpoint] = useState<{ previous: MindMapAppearance; body: string; revision: number }>();
  const [assistantError, setAssistantError] = useState('');
  const elementId = useRef(0);
  const [, setStyleRevision] = useState(0);
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const bodyRevision = useRef(0);
  const loaded = version !== null && content !== '';

  function snapshot(map: MindMap): string {
    return encodeMindMap(map.getData(), appearanceRef.current);
  }

  function setMapAppearance(next: MindMapAppearance) {
    appearanceRef.current = next;
    setAppearance(next);
  }

  function updateMapAppearance(map: MindMap, next: MindMapAppearance) {
    if (map.getLayout() !== next.layout) map.setLayout(next.layout, true);
    map.updateConfig({ rainbowLinesConfig: mindMapRainbowLines(next) });
    map.setThemeConfig(mindMapThemeConfig(next), true);
    setMapAppearance(next);
  }

  function loadBody(map: MindMap, body: string, diskVersion: number) {
    const { root, appearance: next } = decodeMindMap(body);
    bodyRevision.current++;
    cancelRelationship();
    setElement(undefined);
    setTopicDetails(undefined);
    setAssistant(undefined);
    chatContext.current = undefined;
    setAppearanceCheckpoint(undefined);
    setAssistantError('');
    updateMapAppearance(map, next);
    map.setData(root);
    baseline.current = { content: snapshot(map), body, version: diskVersion };
  }

  useEffect(() => {
    if (!loaded || !host.current) return;
    const el = host.current;
    let active = true;
    let observer: ResizeObserver | undefined;
    let cleanupLinks: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void loadMindMapEngine(true)
      .then(Engine => {
        if (!active) return;
        const { root, appearance: initial } = decodeMindMap(content);
        const map = new Engine({
          el,
          data: root,
          layout: initial.layout,
          themeConfig: mindMapThemeConfig(initial),
          rainbowLinesConfig: mindMapRainbowLines(initial),
          defaultGeneralizationText: '概要',
          defaultOuterFrameText: '边界',
          defaultAssociativeLineText: '关系',
          associativeLineIsAlwaysAboveNode: false,
          enableFloatingTopicDrag: true,
          useLeftKeySelectionRightKeyDrag: true,
          disabledClipboard: true,
          customInnerElsAppendTo: el,
          customCheckEnableShortcut: () => el.contains(document.activeElement),
        });
        installMindMapSiblingShortcut(map);
        disableEngineAnnotationTextEditors(map);
        cleanupLinks = installMindMapLinkInteraction(map, el);
        instance.current = map;
        setMapAppearance(initial);
        baseline.current = { content: snapshot(map), body: content, version };
        seenDiskVersion.current = version;
        map.on('node_active', (_node, selected) => {
          if (!active) return;
          setActiveNode(selected[0] ?? null);
          setCanEditHierarchy(selected.length === 1 && !!selected[0].parent && !selected[0].isGeneralization);
          setHasGroupingSelection(selected.some(node => node.parent && !node.isGeneralization));
        });
        map.on('node_click', target => {
          setElement(undefined);
          const source = pendingSource.current && map.renderer.findNodeByUid(pendingSource.current);
          if (!source || target === source || target.isGeneralization) return;
          cancelRelationship();
          addRelationship(map, source, target);
        });
        map.on('node_note_click', (node, event) => {
          event.stopPropagation();
          openTopicDetails(node);
        });
        map.on('draw_click', () => {
          cancelRelationship();
          setElement(undefined);
        });
        map.on('associative_line_click', (_line, _hitbox, source, target) => {
          const sourceId = source.getData().uid;
          const targetId = target.getData().uid;
          if (!sourceId || !targetId) return;
          cancelRelationship();
          const resolveSource = () => map.renderer.findNodeByUid(sourceId);
          setElement({
            id: ++elementId.current,
            kind: '关系线',
            text: source.getData().associativeLineText?.[targetId] ?? '',
            lineStyle: readRelationshipStyle(source.getData().associativeLineStyle?.[targetId]),
            isPresent: () => Boolean(resolveSource()?.getData().associativeLineTargets?.includes(targetId)),
            update: (text, style) => {
              const owner = resolveSource();
              if (owner?.getData().associativeLineTargets?.includes(targetId)) {
                map.execCommand('SET_NODE_DATA', owner, {
                  associativeLineText: { ...owner.getData().associativeLineText, [targetId]: text },
                  associativeLineStyle: { ...owner.getData().associativeLineStyle, [targetId]: toRelationshipStyle(style ?? {}) },
                });
              }
              map.associativeLine.clearActiveLine();
              setElement(undefined);
            },
            remove: () => {
              const owner = resolveSource();
              if (owner) {
                const data = owner.getData();
                const index = data.associativeLineTargets?.indexOf(targetId) ?? -1;
                if (index !== -1) {
                  const labels = { ...data.associativeLineText };
                  const styles = { ...data.associativeLineStyle };
                  delete labels[targetId];
                  delete styles[targetId];
                  map.execCommand('SET_NODE_DATA', owner, {
                    associativeLineTargets: data.associativeLineTargets?.filter((_, item) => item !== index),
                    associativeLinePoint: data.associativeLinePoint?.filter((_, item) => item !== index),
                    associativeLineTargetControlOffsets: data.associativeLineTargetControlOffsets?.filter((_, item) => item !== index),
                    associativeLineText: labels,
                    associativeLineStyle: styles,
                  });
                }
              }
              map.associativeLine.clearActiveLine();
              setElement(undefined);
            },
          });
        });
        map.on('outer_frame_active', (_outline, parent, [start]) => {
          const parentId = parent.getData().uid;
          const frame = parent.children[start]?.getData().outerFrame;
          if (!parentId || !frame) return;
          cancelRelationship();
          const frameTopics = () => map.renderer.findNodeByUid(parentId)?.children
            .filter(node => node.getData().outerFrame?.groupId === frame.groupId) ?? [];
          const changeFrame = (text: string | null) => {
            for (const node of frameTopics()) {
              map.execCommand('SET_NODE_DATA', node, { outerFrame: text === null ? null : { groupId: frame.groupId, text } });
            }
            map.render();
            setElement(undefined);
          };
          setElement({
            id: ++elementId.current,
            kind: '边界',
            text: frame.text ?? '',
            isPresent: () => frameTopics().length > 0,
            update: changeFrame,
            remove: () => changeFrame(null),
          });
        });
        map.on('node_tree_render_end', () => {
          if (active) setStyleRevision(previous => previous + 1);
        });
        map.on('data_change', () => {
          if (!active) return;
          setElement(current => current?.isPresent() ? current : undefined);
          clearTimeout(timer);
          timer = setTimeout(() => {
            // Let the user finish typing before flushing their edit.
            if (el.contains(document.activeElement) &&
                document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable) return;
            void saveCurrent().catch(() => {});
          }, 650);
        });
        let { width, height } = el.getBoundingClientRect();
        observer = new ResizeObserver(() => {
          const next = el.getBoundingClientRect();
          if (!next.width || !next.height || (next.width === width && next.height === height)) return;
          width = next.width;
          height = next.height;
          map.resize();
        });
        observer.observe(el);
        setReady(true);
      })
      .catch(cause => { if (active) setLoadError(String(cause.message ?? cause)); });
    return () => {
      active = false;
      clearTimeout(timer);
      observer?.disconnect();
      cleanupLinks?.();
      const map = instance.current;
      if (map) {
        void saveCurrent().catch(() => {});
        map.destroy();
      }
      instance.current = null;
    };
    // The parent remounts on file change and explicit disk refresh.
    // Changes arriving while mounted are handled below.
  }, [loaded]);

  useEffect(() => {
    const map = instance.current;
    const previous = baseline.current;
    if (!ready || !map || !previous || saving || version === null || version === seenDiskVersion.current) return;
    seenDiskVersion.current = version;
    if (version === previous.version) return;
    if (snapshot(map) !== previous.content) return;
    try {
      loadBody(map, content, version);
      setLoadError('');
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [content, ready, saving, version]);

  async function saveCurrent(): Promise<string> {
    const map = instance.current;
    if (!map || !baseline.current) throw new Error('思维导图尚未加载');
    map.renderer.textEdit.hideEditTextBox();
    const next = snapshot(map);
    const revision = bodyRevision.current;
    const queued = saveQueue.current.catch(() => {}).then(async () => {
      const previous = baseline.current;
      if (!previous) return next;
      // A reload or restore supersedes saves captured from the earlier body.
      if (revision !== bodyRevision.current) return previous.body;
      if (next === previous.content) return previous.body;
      setSaving(true);
      setSaveError('');
      try {
        const result = await window.todoList.document.write(todoId, fileName, next, previous.version);
        if (revision !== bodyRevision.current) return baseline.current?.body ?? next;
        if (!result.ok) throw new Error(result.message ?? '思维导图保存失败');
        baseline.current = { content: next, body: next, version: result.data.version };
      } catch (cause) {
        if (revision !== bodyRevision.current) return baseline.current?.body ?? next;
        setSaveError(cause instanceof Error ? cause.message : String(cause));
        throw cause;
      } finally {
        setSaving(false);
      }
      return next;
    });
    saveQueue.current = queued;
    return queued;
  }

  function changeAppearance(setting: Partial<MindMapAppearance>) {
    const map = instance.current;
    if (!map) return;
    const next = { ...appearanceRef.current, ...setting };
    const layoutChanged = map.getLayout() !== next.layout;
    updateMapAppearance(map, next);
    map.render(layoutChanged ? () => map.view.fit() : undefined, layoutChanged ? 'changeLayout' : 'changeTheme');
    void saveCurrent().catch(() => {});
  }

  function changeNodeStyle(uid: string, scope: MindMapStyleScope, style: MindMapNodeStyle | null) {
    const map = instance.current;
    if (!map) return;
    const root = map.getData();
    const activeUids = new Set(map.renderer.activeNodeList.map(node => node.getData().uid));
    if (applyMindMapNodeStyle(root, uid, scope, style, activeUids)) map.updateData(root);
  }

  function cancelRelationship() {
    if (!pendingSource.current) return;
    pendingSource.current = undefined;
    setPickingTarget(false);
  }

  function addRelationship(map: MindMap, source: MindMapCanvasNode, target: MindMapCanvasNode) {
    if (source === target) return;
    map.execCommand('ADD_ASSOCIATIVE_LINE', source, target);
  }

  function startRelationship() {
    const map = instance.current;
    if (!map) return;
    const [source, target] = map.renderer.activeNodeList.filter(node => !node.isGeneralization);
    if (!source) return;
    if (target) addRelationship(map, source, target);
    else {
      pendingSource.current = source.getData().uid;
      setPickingTarget(Boolean(pendingSource.current));
    }
  }

  function openTopicDetails(node: MindMapCanvasNode) {
    const { uid, text, note, tag, icon, hyperlink, numbering, numberingOptions } = node.getData();
    if (!uid || node.isGeneralization) return;
    cancelRelationship();
    setElement(undefined);
    setAssistant(undefined);
    setTopicDetails({ uid, title: text, note, tag, icon, hyperlink, numbering, numberingOptions });
  }

  function appearanceSuggestion(proposal: MindMapAppearanceProposal) {
    const previous = appearanceRef.current;
    const next = { ...previous };
    const changes: string[] = [];
    if (proposal.layout && proposal.layout !== previous.layout) {
      next.layout = proposal.layout;
      changes.push(`布局｜${mindMapLayouts[previous.layout]} → ${mindMapLayouts[next.layout]}`);
    }
    if (proposal.theme && (proposal.theme !== previous.theme || previous.palette)) {
      next.theme = proposal.theme;
      next.palette = undefined;
      changes.push(`主题｜${previous.palette ? '导入配色' : mindMapThemes[previous.theme]} → ${mindMapThemes[next.theme]}`);
    }
    if (proposal.branchColors !== undefined && proposal.branchColors !== previous.branchColors) {
      next.branchColors = proposal.branchColors;
      changes.push(`分支配色｜${next.branchColors ? '多色分支' : '统一配色'}`);
    }
    if (!changes.length) throw new Error('AI 推荐的样式与当前相同，请调整要求后重新生成。');
    return { next, changes };
  }

  async function suggestBranches(uid: string, instruction: string, mode: MindMapAssistantMode) {
    const map = instance.current;
    const target = map?.renderer.findNodeByUid(uid);
    if (!map || !target) throw new Error('目标主题已不存在。');
    map.renderer.textEdit.hideEditTextBox();
    const base = { body: snapshot(map), revision: bodyRevision.current };
    assistantBase.current = base;
    const tree = map.getData();
    const appearance = appearanceRef.current;
    const prefix = mode === 'appearance'
      ? `当前布局：${appearance.layout}\n当前主题：${appearance.palette ? '导入配色' : appearance.theme}\n多色分支：${appearance.branchColors}\n` : '';
    const branch = findMindMapTopic(tree, uid);
    if (!branch) throw new Error('目标主题已不存在。');
    const result = await window.todoList.document.mindMapSuggest({
      instruction, target: (mode === 'appearance' ? tree.data.text : target.getData().text).slice(0, 500),
      outline: mindMapOutline(mode === 'edit' ? branch : tree, mode === 'edit', prefix), mode,
    });
    if (!result.ok) throw new Error(result.message);
    const proposal = result.data;
    const changes = proposal.kind === 'edit' ? applyMindMapEdits(branch, proposal.edits)
      : proposal.kind === 'appearance' ? appearanceSuggestion(proposal.appearance).changes : [];
    return { proposal, changes };
  }

  useEffect(() => {
    if (!ready) return;
    const editorId = crypto.randomUUID();
    const registration = { editorId, todoId, fileName };
    const dispose = window.todoList.on('app:mind-map-canvas', command => {
      if (command.editorId !== editorId) return;
      const respond = (result: import('@ai-todo/contracts').MindMapCanvasResponse) => {
        void window.todoList.document.mindMapCanvasResponse(result).catch(() => {});
      };
      const reply = { editorId, requestId: command.requestId };
      try {
        const map = instance.current;
        if (!map) throw new Error('导图还没有准备好。');
        const node = map.renderer.activeNodeList.find(node => !node.isGeneralization) ?? map.renderer.root;
        const uid = node?.getData().uid;
        if (!uid) throw new Error('找不到当前主题。');
        const body = snapshot(map);
        const revision = bodyRevision.current;
        const branch = findMindMapTopic(map.getData(), uid);
        if (!branch) throw new Error('找不到当前主题。');
        if (command.kind === 'context') {
          const token = crypto.randomUUID();
          chatContext.current = { token, uid, body, revision };
          const appearance = appearanceRef.current;
          respond({ ...reply, ok: true, context: {
            revision: token, target: branch.data.text.slice(0, 500),
            outline: mindMapOutline(branch, true, `当前布局：${appearance.layout}，主题：${appearance.theme}\n`),
          } });
          return;
        }
        const base = chatContext.current;
        if (!base || command.revision !== base.token || uid !== base.uid || base.body !== body || base.revision !== revision) {
          throw new Error('导图或所选主题已变化，请重新读取当前导图。');
        }
        const proposal = command.proposal;
        const changes = proposal.kind === 'edit' ? applyMindMapEdits(branch, proposal.edits)
          : proposal.kind === 'appearance' ? appearanceSuggestion(proposal.appearance).changes : [];
        assistantBase.current = base;
        setOutlineOpen(false);
        setTopicDetails(undefined);
        setElement(undefined);
        cancelRelationship();
        setAssistant({ uid, title: node.getData().text, requestId: command.requestId, preview: { proposal, changes } });
        respond({ ...reply, ok: true });
      } catch (cause) {
        respond({ ...reply, ok: false, error: cause instanceof Error ? cause.message : '无法在导图中预览建议。' });
      }
    });
    void window.todoList.document.mindMapCanvasRegister({ ...registration, active: true }).catch(() => {});
    return () => {
      dispose();
      chatContext.current = undefined;
      void window.todoList.document.mindMapCanvasRegister({ ...registration, active: false }).catch(() => {});
    };
  }, [ready, todoId, fileName]);

  function applyBranches(uid: string, proposal: MindMapProposal) {
    const map = instance.current;
    const base = assistantBase.current;
    if (!map || !base || base.revision !== bodyRevision.current || snapshot(map) !== base.body) {
      throw new Error('导图已修改，请重新生成建议。');
    }
    if (proposal.kind === 'appearance') {
      const previous = appearanceRef.current;
      const { next } = appearanceSuggestion(proposal.appearance);
      const layoutChanged = previous.layout !== next.layout;
      updateMapAppearance(map, next);
      setAssistant(undefined);
      setAssistantError('');
      map.render(() => {
        if (instance.current !== map || bodyRevision.current !== base.revision) return;
        if (layoutChanged) map.view.fit();
        setAppearanceCheckpoint({ previous, body: snapshot(map), revision: base.revision });
        void saveCurrent().catch(() => {});
      }, layoutChanged ? 'changeLayout' : 'changeTheme');
      return;
    }
    const tree = map.getData();
    function toTopic(branch: MindMapSuggestion): MindMapNode {
      return { data: { uid: crypto.randomUUID(), text: branch.title, expand: true }, children: branch.children.map(toTopic) };
    }
    const target = findMindMapTopic(tree, uid);
    if (!target) throw new Error('目标主题已不存在。');
    if (proposal.kind === 'edit') applyMindMapEdits(target, proposal.edits);
    else {
      target.data.expand = true;
      target.children.push(...proposal.branches.map(toTopic));
    }
    map.updateData(tree);
    setAssistant(undefined);
  }

  function updateTopicDetails(uid: string, details: MindMapTopicDetails) {
    const map = instance.current;
    const topic = map?.renderer.findNodeByUid(uid);
    if (topic && map) {
      const previous = topic.getData();
      if ((previous.note ?? '') !== (details.note ?? '')) map.execCommand('SET_NODE_NOTE', topic, details.note ?? '');
      if (JSON.stringify(previous.tag ?? []) !== JSON.stringify(details.tag ?? [])) {
        map.execCommand('SET_NODE_TAG', topic, details.tag ?? []);
      }
      if (JSON.stringify(previous.icon ?? []) !== JSON.stringify(details.icon ?? [])) {
        map.execCommand('SET_NODE_ICON', topic, details.icon ?? []);
      }
      if ((previous.hyperlink ?? '') !== (details.hyperlink ?? '')) {
        map.execCommand('SET_NODE_HYPERLINK', topic, details.hyperlink ?? '');
      }
      if (previous.numbering !== details.numbering) {
        map.execCommand('SET_NODE_DATA', topic, { numbering: details.numbering, numberingOptions: details.numberingOptions });
        map.render();
      }
    }
    setTopicDetails(undefined);
  }

  async function download(format: MindMapExportFormat) {
    const map = instance.current;
    if (!map || exporting) return;
    if (exportMenu.current) exportMenu.current.open = false;
    exportTrigger.current?.focus();
    setExporting(true);
    setExportError('');
    try {
      map.renderer.textEdit.hideEditTextBox();
      await exportMindMap(snapshot(map), fileName, format);
    } catch (cause) {
      setExportError(`导出失败：${cause instanceof Error ? cause.message : String(cause)}`);
    } finally {
      setExporting(false);
    }
  }

  return <div className="docs-workspace__drawing" onKeyDown={event => {
    if (ready && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      setOutlineOpen(false);
      setFindOpen(true);
    }
    if (event.key === 'Escape') {
      if (assistant) setAssistant(undefined);
      else if (topicDetails) setTopicDetails(undefined);
      else if (findOpen) setFindOpen(false);
      else cancelRelationship();
    }
  }}>
    <div role="toolbar" aria-label="思维导图工具" className="md-editor__toolbar mind-map-toolbar">
      <button type="button" className="md-editor__tb-btn" title="保存" aria-label="保存"
        disabled={!ready || saving} onClick={() => void saveCurrent().catch(() => {})}><IconSave size={14} /></button>
      {!outlineOpen && <>
        <button type="button" className="md-editor__tb-btn" title="添加子节点" aria-label="添加子节点" disabled={!ready} onClick={() => {
        const map = instance.current;
        if (!map?.renderer.root) return;
        const { activeNodeList, root } = map.renderer;
        map.execCommand('INSERT_CHILD_NODE', true, activeNodeList.length ? activeNodeList : [root]);
      }}><IconPlus size={14} /></button>
      <button type="button" className="md-editor__tb-btn" title="添加浮动主题" aria-label="添加浮动主题" disabled={!ready}
        onClick={() => {
          const map = instance.current;
          const root = map?.renderer.root;
          if (!map || !root) return;
          const floatingCount = root.children.filter(child => child.getData().floating).length;
          map.execCommand('INSERT_CHILD_NODE', true, [root], {
            text: '浮动主题', floating: true, customLeft: root.left + root.width + 100, customTop: root.top - 90 - floatingCount * 50,
          });
        }}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeLinecap="round" aria-hidden="true">
          <rect x="2" y="3" width="12" height="10" rx="2" strokeDasharray="2 2" />
          <path d="M5.5 8h5M8 5.5v5" />
        </svg>
      </button>
      <button type="button" className="md-editor__tb-btn" title="插入父节点" aria-label="插入父节点"
        disabled={!ready || !canEditHierarchy} onClick={() => instance.current?.execCommand('INSERT_PARENT_NODE')}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 4h6M8 1v6m0 2v2m0 0H4v3m4-3h4v3" />
        </svg>
      </button>
      <button type="button" className="md-editor__tb-btn"
        title={activeNode?.getData().floating ? '接回父节点' : '转为浮动主题'}
        aria-label={activeNode?.getData().floating ? '接回父节点' : '转为浮动主题'}
        disabled={!ready || !canEditHierarchy}
        onClick={() => {
          const map = instance.current;
          const node = map?.renderer.activeNodeList[0];
          if (!map || !node?.parent || node.isGeneralization || map.renderer.activeNodeList.length !== 1) return;
          map.execCommand('SET_NODE_DATA', node, node.getData().floating
            ? { floating: undefined, customLeft: undefined, customTop: undefined }
            : { floating: true, customLeft: node.left, customTop: node.top });
          map.render();
        }}>
        {activeNode?.getData().floating ? <IconLink size={14} /> : <IconLinkOff size={14} />}
      </button>
      <button type="button" className="md-editor__tb-btn" title="删除节点" aria-label="删除节点" disabled={!ready}
        onClick={() => instance.current?.execCommand('REMOVE_NODE')}><IconTrash size={14} /></button>
      <button type="button" className="md-editor__tb-btn" title="仅删除此节点，保留子节点" aria-label="仅删除此节点，保留子节点"
        disabled={!ready || !canEditHierarchy} onClick={() => instance.current?.execCommand('REMOVE_CURRENT_NODE')}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m6 2 4 4m0-4L6 6m2 3v2m0 0H4v3m4-3h4v3" />
        </svg>
      </button>
      <span className="md-editor__tb-sep" aria-hidden="true" />
      <button type="button" className={`md-editor__tb-btn${pickingTarget ? ' is-active' : ''}`}
        title="添加关系线" aria-label="添加关系线" disabled={!activeNode || activeNode.isGeneralization}
        onClick={() => pickingTarget ? cancelRelationship() : startRelationship()}><IconLink size={14} /></button>
      <button type="button" className="md-editor__tb-btn" title="添加边界（Ctrl 可多选）" aria-label="添加边界"
        disabled={!hasGroupingSelection} onClick={() => instance.current?.execCommand('ADD_OUTER_FRAME')}><IconMindMapBoundary size={14} /></button>
      <button type="button" className="md-editor__tb-btn" title="添加概要（Ctrl 可多选）" aria-label="添加概要"
        disabled={!hasGroupingSelection} onClick={() => instance.current?.execCommand('ADD_GENERALIZATION', { text: '概要' }, false)}><IconMindMapSummary size={14} /></button>
      <button type="button" className="md-editor__tb-btn" title="主题详情" aria-label="主题详情"
        disabled={!activeNode || activeNode.isGeneralization}
        onClick={() => { if (activeNode) openTopicDetails(activeNode); }}><IconMindMapNote size={14} /></button>
      <button type="button" className="md-editor__tb-btn" title="AI 导图助手" aria-label="AI 导图助手"
        aria-expanded={!!assistant} disabled={!ready || activeNode?.isGeneralization}
        onClick={() => {
          const node = activeNode ?? instance.current?.renderer.root;
          const data = node?.getData();
          if (!data?.uid) return;
          cancelRelationship();
          setElement(undefined);
          setTopicDetails(undefined);
          setAssistant(assistant ? undefined : { uid: data.uid, title: data.text });
        }}><IconSparkle size={14} /></button>
      {appearanceCheckpoint && <button type="button" className="md-editor__tb-btn" title="撤销 AI 样式" aria-label="撤销 AI 样式"
        onClick={() => {
          const map = instance.current;
          setAppearanceCheckpoint(undefined);
          if (!map || bodyRevision.current !== appearanceCheckpoint.revision || snapshot(map) !== appearanceCheckpoint.body) {
            setAssistantError('导图已有后续编辑，无法撤销这次 AI 样式修改。');
            return;
          }
          changeAppearance(appearanceCheckpoint.previous);
        }}><IconUndo size={14} /></button>}
      </>}
      <span className="md-editor__tb-sep" aria-hidden="true" />
      <button type="button" className="md-editor__tb-btn" title="撤销" aria-label="撤销" disabled={!ready}
        onClick={() => instance.current?.execCommand('BACK')}><IconUndo size={14} /></button>
      <button type="button" className="md-editor__tb-btn" title="重做" aria-label="重做" disabled={!ready}
        onClick={() => instance.current?.execCommand('FORWARD')}><IconRedo size={14} /></button>
      {!outlineOpen && <>
      <span className="md-editor__tb-sep" aria-hidden="true" />
      <button type="button" className="md-editor__tb-btn" title="缩小" aria-label="缩小" disabled={!ready}
        onClick={() => instance.current?.view.narrow()}><IconMinus size={14} /></button>
      <button type="button" className="md-editor__tb-btn" title="放大" aria-label="放大" disabled={!ready}
        onClick={() => instance.current?.view.enlarge()}><IconPlus size={14} /></button>
      <button type="button" className="md-editor__tb-btn" title="适应画布" aria-label="适应画布" disabled={!ready}
        onClick={() => instance.current?.view.fit()}><IconFullscreenExit size={14} /></button>
      <button type="button" className={`md-editor__tb-btn${navigatorOpen ? ' is-active' : ''}`}
        title="导图导航" aria-label="导图导航" aria-pressed={navigatorOpen} disabled={!ready}
        onClick={() => setNavigatorOpen(open => !open)}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
          <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
          <rect x="7" y="7" width="5" height="4" rx=".5" />
        </svg>
      </button>
      <span className="md-editor__tb-sep" aria-hidden="true" />
      <button type="button" className={`md-editor__tb-btn${findOpen ? ' is-active' : ''}`}
        title="导图内查找（Ctrl+F）" aria-label="导图内查找" aria-expanded={findOpen}
        disabled={!ready} onClick={() => setFindOpen(open => !open)}><IconSearch size={14} /></button>
      <button type="button" className={`md-editor__tb-btn${styleOpen ? ' is-active' : ''}`}
        title="样式" aria-label="样式"
        aria-expanded={styleOpen} aria-controls={styleOpen ? stylePanelId : undefined}
        disabled={!ready} onClick={() => setStyleOpen(open => !open)}><IconPalette size={14} /></button>
      </>}
      <button type="button" className={`md-editor__tb-btn${outlineOpen ? ' is-active' : ''}`}
        title="大纲视图" aria-label="大纲视图" aria-pressed={outlineOpen} disabled={!ready}
        onClick={() => {
          instance.current?.renderer.textEdit.hideEditTextBox();
          cancelRelationship();
          setElement(undefined);
          setTopicDetails(undefined);
          setFindOpen(false);
          setOutlineOpen(open => !open);
        }}><IconListUl size={14} /></button>
      {ready && <details className="mind-map-export" ref={exportMenu} aria-busy={exporting}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
        }}
        onKeyDown={event => {
          if (event.key !== 'Escape') return;
          event.currentTarget.open = false;
          exportTrigger.current?.focus();
          event.stopPropagation();
        }}>
        <summary className="md-editor__tb-btn" ref={exportTrigger} title="导出思维导图" aria-label="导出思维导图">
          <IconDownload size={14} />
        </summary>
        <div className="mind-map-export__formats" role="group" aria-label="导出格式">
          <button type="button" disabled={exporting} onClick={() => void download('png')}>PNG 图片</button>
          <button type="button" disabled={exporting} onClick={() => void download('svg')}>SVG 矢量图</button>
          <button type="button" disabled={exporting} onClick={() => void download('pdf')}>PDF 单页</button>
          <button type="button" disabled={exporting} onClick={() => void download('md')}>Markdown 大纲</button>
          <button type="button" disabled={exporting} onClick={() => void download('opml')}>OPML 大纲</button>
          <button type="button" disabled={exporting} onClick={() => void download('xmind')}>XMind 工作簿</button>
        </div>
      </details>}
      {ready && <DocumentVersions todoId={todoId} fileName={fileName}
        versionPreview={MindMapVersionPreview}
        versionPanel={versionPanel}
        beforeCreate={saveCurrent} readDraftContent={() => {
          if (!instance.current) return;
          const draft = snapshot(instance.current);
          return draft === baseline.current?.content ? undefined : draft;
        }}
        onRestored={(body, restoredVersion) => {
          const map = instance.current;
          if (!map) return;
          loadBody(map, body, restoredVersion);
          setSaveError('');
        }} />}
    </div>
    {(loadError || saveError || exportError || assistantError || error) && <div role="alert">{loadError || saveError || exportError || assistantError || error}</div>}
    <div className="mind-map-body">
      <div className="mind-map-viewport">
        <div ref={host} tabIndex={outlineOpen ? -1 : 0} aria-hidden={outlineOpen || undefined}
          aria-label="思维导图画布" className={`mind-map-canvas${outlineOpen ? ' is-outlined' : ''}`}
          onMouseDownCapture={event => {
            if (!(event.target instanceof HTMLElement && event.target.isContentEditable)) {
              event.currentTarget.focus({ preventScroll: true });
            }
          }}
          onPasteCapture={event => {
            event.preventDefault();
            event.stopPropagation();
            if (event.target instanceof HTMLElement && event.target.isContentEditable) {
              document.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
            }
          }}
          onDropCapture={event => { event.preventDefault(); event.stopPropagation(); }} />
        {navigatorOpen && !outlineOpen && ready && host.current && instance.current &&
          <MindMapNavigator host={host.current} map={instance.current} />}
        {pickingTarget && <div className="mind-map-element-form">
          <span role="status">选择关系线的目标节点</span>
          <button type="button" className="md-editor__tb-btn" onClick={cancelRelationship}>取消</button>
        </div>}
        {element && <MindMapElementForm key={element.id} selection={element} />}
        {!outlineOpen && assistant && <MindMapAssistant key={assistant.requestId ?? assistant.uid} title={assistant.title}
          initialPreview={assistant.preview}
          suggest={(instruction, mode) => suggestBranches(assistant.uid, instruction, mode)}
          apply={branches => applyBranches(assistant.uid, branches)} close={() => setAssistant(undefined)} />}
        {topicDetails && instance.current && <MindMapTopicDetailsForm key={topicDetails.uid} title={topicDetails.title} details={topicDetails}
          targets={indexMindMapTopics(instance.current.getData()).filter(topic => topic.uid !== topicDetails.uid)}
          onApply={details => updateTopicDetails(topicDetails.uid, details)} onClose={() => setTopicDetails(undefined)} />}
        {findOpen && instance.current && <MindMapFindPanel tree={instance.current.getData()}
          onSelect={uid => instance.current?.execCommand('GO_TARGET_NODE', uid)}
          onClose={() => setFindOpen(false)} />}
        {outlineOpen && instance.current && <MindMapOutliner tree={instance.current.getData()}
          initialUid={activeNode?.getData().uid}
          onAction={(uid, action) => instance.current ? performMindMapOutlineAction(instance.current, uid, action) : undefined}
          onRename={(uid, text) => { if (instance.current) renameMindMapOutlineTopic(instance.current, uid, text); }}
          onLocate={uid => {
            setOutlineOpen(false);
            instance.current?.execCommand('GO_TARGET_NODE', uid);
          }} />}
      </div>
      {!outlineOpen && styleOpen && <MindMapStylePanel id={stylePanelId} appearance={appearance} activeNode={activeNode?.isGeneralization ? null : activeNode}
        onAppearanceChange={changeAppearance} onNodeStyleChange={changeNodeStyle} />}
    </div>
  </div>;
}
