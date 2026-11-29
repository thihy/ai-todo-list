// ExcalidrawEditor — reusable Excalidraw canvas for a single drawing.
//
// Extracted from DrawingPane so the same mount logic can be embedded inside
// the DocumentsView drawing tab (in-place editing) AND inside the legacy
// DrawingPane route. The canvas lazily imports @excalidraw/excalidraw to
// keep startup snappy and uses an imperative createRoot mount (Excalidraw's
// own React tree, not ours) so its internal state survives unmount-free
// re-renders.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  useToastBus,
  useAppEvent,
  type DocumentVersionPanelContribution,
} from '@ai-todo/app-ui';
import { useDrawing } from './hooks/use-drawing.js';
import { applySkeletonBatch, type MinimalExcalidrawApi, type SceneSaver } from './apply.js';
import { readLiveDrawingContext } from './live-context.js';
import { LiveDrawingEngine } from './live-engine.js';
import { CaptureUpdateAction } from '@excalidraw/excalidraw';
import { drawingDocumentState } from './scene-state.js';
import { exportDrawingPng } from './export.js';
import { DrawingAnnotations } from './DrawingAnnotations.js';
import { VersionDrawingPreview } from './VersionDrawingPreview.js';
import './editor.css';

// Excalidraw's vendor CSS. The package ships its CSS as a separate
// `index.css` entry (not auto-injected by the JS bundle), so it must be
// imported explicitly — otherwise `.excalidraw` has no `height: 100%` /
// `overflow: hidden` and grows to its content height (the canvas's inline
// `style.height`). That creates a feedback loop: a transient measurement
// during a layout transition gets baked into `state.height`, the next
// paint pushes the canvas to that height, `.excalidraw` follows, and
// `updateDOMRect` reads it back — in practice ballooning to 19M px and
// rendering every toolbar icon / shape at the same gigantic scale.
// Loading this CSS gives `.excalidraw` its `height: 100%; overflow: hidden`
// rules so the host's bounded height (`.docs-workspace__excalidraw`'s
// `height: 600px`) is what `updateDOMRect` reads back.
import '@excalidraw/excalidraw/index.css';

// Strip esm.sh url() entries from any FontFace src so Excalidraw (which
// unconditionally appends its esm.sh ASSETS_FALLBACK_URL as a fallback src
// for every canvas font) never asks the browser to fetch from esm.sh — that
// attempt is what CSP `font-src` blocks and logs per font per variant.
// Idempotent: patches window.FontFace exactly once across remounts.
let excalFontFaceFilterInstalled = false;
function installExcalidrawFontFaceFilter(): void {
  if (excalFontFaceFilterInstalled || typeof window.FontFace !== 'function') return;
  excalFontFaceFilterInstalled = true;
  const Native = window.FontFace;
  const wrapper = function FontFace(
    this: unknown,
    family: string,
    source: string,
    descriptors?: FontFaceDescriptors,
  ): FontFace {
    const cleaned = stripEsmShFromSrc(typeof source === 'string' ? source : String(source));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return new (Native as any)(family, cleaned, descriptors) as FontFace;
  } as unknown as typeof FontFace;
  // Keep `instanceof window.FontFace` true for the native instances we
  // return (their prototype chain is Native.prototype).
  (wrapper as unknown as { prototype: unknown }).prototype = Native.prototype;
  (window as unknown as { FontFace: typeof FontFace }).FontFace = wrapper;
}

// A FontFace src is a comma-separated list of `url(...) format(...)` entries.
// Drop any entry whose url() points at esm.sh. If that would empty the list
// (no local entry present), leave the source untouched so we never hand the
// native constructor an invalid empty src.
function stripEsmShFromSrc(source: string): string {
  const parts = source.split(',').map((s) => s.trim()).filter(Boolean);
  const kept = parts.filter((p) => !/esm\.sh\//.test(p));
  return kept.length > 0 ? kept.join(', ') : source;
}

function DrawingVersionPreview({
  content,
  sourceId,
  viewport,
  onViewport,
}: React.ComponentProps<typeof VersionDrawingPreview>) {
  return (
    <VersionDrawingPreview
      content={content}
      sourceId={sourceId}
      viewport={viewport}
      onViewport={onViewport}
    />
  );
}

const canvasActionStyle: React.CSSProperties = {
  background: 'var(--bg-surface)', color: 'var(--fg-primary)', border: '1px solid var(--border-default)',
  borderRadius: 8, padding: '5px 9px', fontSize: 12, lineHeight: '18px',
  display: 'inline-flex', alignItems: 'center', gap: 5, boxShadow: '0 2px 8px #0001',
};

export interface DrawingEditorProps {
  DocumentVersions: React.ComponentType<{
    todoId: string;
    fileName: string;
    style: React.CSSProperties;
    versionPreview: typeof DrawingVersionPreview;
    versionPanel?: DocumentVersionPanelContribution;
    readDraftContent: () => string | undefined;
    beforeCreate: () => Promise<string>;
  }>;
  todoId: string;
  drawingId: string;
  className?: string;
  versionPanel?: DocumentVersionPanelContribution;
  onSave?: SceneSaver;
}

export const ExcalidrawEditor: React.FC<DrawingEditorProps> = ({
  todoId,
  drawingId,
  className,
  versionPanel,
  onSave,
  DocumentVersions,
}) => {
  const { scene, error } = useDrawing(drawingId);
  const toast = useToastBus();
  const hostRef = useRef<HTMLDivElement>(null);
  const [annotationControls, setAnnotationControls] = useState<HTMLDivElement | null>(null);
  const apiRef = useRef<MinimalExcalidrawApi | null>(null);
  const [annotationApi, setAnnotationApi] = useState<MinimalExcalidrawApi | null>(null);
  const [annotationMode, setAnnotationMode] = useState(false);
  const annotationModeRef = useRef(annotationMode);
  annotationModeRef.current = annotationMode;
  const latestScene = useRef(scene);
  latestScene.current = scene;
  const mountedScene = useRef(scene);
  const saveRef = useRef<SceneSaver>(() => {});
  saveRef.current = onSave ?? ((id, value) => defaultSave(todoId, id, value));
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const autosaveRef = useRef<{ cancel(): void } | null>(null);
  const sceneLoaded = scene !== null;
  const applyingRef = useRef(false);
  const readVersionScene = useCallback(() => {
    const api = apiRef.current;
    if (!api || applyingRef.current) return;
    const state = api.getAppState();
    if (state.isLoading) return;
    return {
      elements: api.getSceneElements(),
      appState: drawingDocumentState(state),
      files: api.getFiles?.(),
    };
  }, []);
  const readDraftContent = useCallback(() => {
    const snapshot = readVersionScene();
    return snapshot && JSON.stringify(snapshot);
  }, [readVersionScene]);
  const applyingCountRef = useRef(0);
  const engineRef = useRef<LiveDrawingEngine | null>(null);
  const [lastAiCheckpoint, setLastAiCheckpoint] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [narrowActions, setNarrowActions] = useState(false);
  useEffect(() => { setLastAiCheckpoint(null); setRestoring(false); }, [drawingId]);
  useEffect(() => {
    const node = hostRef.current;
    if (!node) return;
    const measure = () => setNarrowActions(node.clientWidth < 800);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure); observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // External writes update the existing editor: remounting here can replace
  // focused DOM and leave a detached editor's global listeners behind.
  useEffect(() => {
    const api = apiRef.current;
    if (!scene || !api || api.getAppState().isLoading === true || mountedScene.current === scene) return;
    if (applyingRef.current) {
      mountedScene.current = scene;
      return;
    }
    autosaveRef.current?.cancel();
    mountedScene.current = scene;
    if (scene.files) api.addFiles?.(Object.values(scene.files));
    api.updateScene({
      elements: scene.elements,
      appState: drawingDocumentState(scene.appState ?? {}),
      collaborators: new Map(),
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }, [scene]);

  useAppEvent('app:drawing-apply', (payload) => {
    if (payload.drawingId !== drawingId) return;
    const api = apiRef.current;
    void (async () => {
      applyingCountRef.current++; applyingRef.current = true;
      const result = !api || api.getAppState().isLoading === true
        ? { ok: false, error: '画布尚未就绪。' }
        : await applySkeletonBatch({
            api, drawingId, skeletons: payload.skeletons,
            save: (id, value) => saveRef.current(id, value),
            scrollToContent: payload.scrollToContent,
            beforeApply: () => autosaveRef.current?.cancel(),
          });
      applyingCountRef.current--; applyingRef.current = applyingCountRef.current > 0;
      await window.todoList.drawing.applied({
        opId: payload.opId, drawingId, ok: result.ok, error: result.error,
      });
      toastRef.current.push(result.ok
        ? { kind: 'success', message: 'AI 已绘制到画布', ttl: 1500 }
        : { kind: 'error', message: `AI 绘制失败：${result.error ?? '未知错误'}`, ttl: 3000 });
    })();
  });

  useAppEvent('app:drawing-export', (payload) => {
    if (payload.drawingId !== drawingId) return;
    const api = apiRef.current;
    void (async () => {
      try {
        if (!api) throw new Error('画布尚未就绪。');
        const image = await exportDrawingPng(api);
        await window.todoList.drawing.exported({ ...payload, ok: true, ...image });
      } catch (cause) {
        await window.todoList.drawing.exported({ ...payload, ok: false,
          error: cause instanceof Error ? cause.message : String(cause) });
      }
    })();
  });

  useAppEvent('app:drawing-context', payload => {
    if (payload.drawingId !== drawingId) return;
    const api = apiRef.current;
    void (async () => {
      try {
        if (!api) throw new Error('画布尚未就绪');
        const context = await readLiveDrawingContext(api, drawingId);
        if (payload.includeActions) {
          if (!api.getNativeActions) throw Error('原生 action 桥接不可用，请检查应用构建版本');
          context.nativeActions = api.getNativeActions();
        }
        await window.todoList.drawing.contextResult({ ...payload, ok: true, context });
      } catch (cause) {
        await window.todoList.drawing.contextResult({ ...payload, ok: false, error: cause instanceof Error ? cause.message : String(cause) });
      }
    })();
  });

  useAppEvent('app:drawing-engine', payload => {
    if (payload.drawingId !== drawingId) return;
    const engine = engineRef.current;
    const mutating = payload.kind !== 'outcome';
    if (mutating) { applyingCountRef.current++; applyingRef.current = true; }
    void (async () => {
      try {
        const api = apiRef.current;
        if (mutating && annotationModeRef.current && api) {
          api.updateScene({ appState: { viewModeEnabled: false }, captureUpdate: CaptureUpdateAction.NEVER });
          for (let attempt = 0; api.getAppState().viewModeEnabled && attempt < 30; attempt++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        }
        const result = engine ? await engine.execute(payload) : { drawingId, opId: payload.opId, ok: false, state: 'completed' as const, code: 'unavailable' as const, error: '画布尚未就绪', liveChanged: false };
        if (engineRef.current === engine && result.liveChanged) {
          if ((payload.kind === 'apply' || payload.kind === 'native-action') && result.checkpointId) setLastAiCheckpoint(result.checkpointId);
          if (payload.kind === 'restore' && result.ok) setLastAiCheckpoint(null);
        }
        await window.todoList.drawing.engineResult(result);
      } finally {
        if (mutating && annotationModeRef.current) apiRef.current?.updateScene({ appState: { viewModeEnabled: true }, captureUpdate: CaptureUpdateAction.NEVER });
        if (mutating) { applyingCountRef.current--; applyingRef.current = applyingCountRef.current > 0; }
      }
    })();
  });

  useEffect(() => {
    if (!drawingId || !sceneLoaded || !hostRef.current) return;
    let cancelled = false;
    let root: Root | null = null;
    let mountNode: HTMLDivElement | null = null;
    let ready = false;
    let readinessTimer: ReturnType<typeof setTimeout> | undefined;
    let removeKeyDown: (() => void) | undefined;
    const autosave = debounced((elements: unknown[], state: Record<string, unknown>) => {
      if (cancelled || state.isLoading === true) return;
      void Promise.resolve(saveRef.current(drawingId, {
        elements, appState: drawingDocumentState(state), files: apiRef.current?.getFiles?.(),
      })).catch((error: unknown) => {
        toastRef.current.push({ kind: 'error', message: `保存绘图失败：${error instanceof Error ? error.message : String(error)}`, ttl: 3000 });
      });
    }, 600);
    autosaveRef.current = autosave;

    const reportReady = (): void => {
      if (cancelled || ready) return;
      const api = apiRef.current;
      if (!api || api.getAppState().isLoading === true) {
        readinessTimer = setTimeout(reportReady, 16);
        return;
      }
      const fresh = latestScene.current;
      if (fresh && fresh !== mountedScene.current) {
        mountedScene.current = fresh;
        if (fresh.files) api.addFiles?.(Object.values(fresh.files));
        api.updateScene({ elements: fresh.elements, appState: drawingDocumentState(fresh.appState ?? {}),
          collaborators: new Map(), captureUpdate: CaptureUpdateAction.NEVER });
      }
      ready = true;
      void window.todoList.drawing.canvasReady({ drawingId });
    };

    void (async () => {
      (window as unknown as { EXCALIDRAW_ASSET_PATH: string }).EXCALIDRAW_ASSET_PATH = '/excalidraw/';
      installExcalidrawFontFaceFilter();
      const mod = await import('@excalidraw/excalidraw');
      if (cancelled || !hostRef.current || !latestScene.current) return;
      // Each root owns a separate child. Deferred teardown can only remove
      // its old child, never clear a newer canvas mounted in the same host.
      mountNode = document.createElement('div');
      mountNode.style.height = '100%';
      hostRef.current.replaceChildren(mountNode);
      root = createRoot(mountNode);
      const initial = latestScene.current;
      mountedScene.current = initial;
      root.render(React.createElement(mod.Excalidraw, {
        initialData: { elements: initial.elements, files: initial.files,
          appState: { ...drawingDocumentState(initial.appState ?? {}), viewModeEnabled: false, zenModeEnabled: false, collaborators: new Map() } } as never,
        excalidrawAPI: (api) => {
          if (cancelled) return;
          apiRef.current = api as unknown as MinimalExcalidrawApi;
          setAnnotationApi(apiRef.current);
          const mountedApi = apiRef.current;
          engineRef.current = new LiveDrawingEngine(mountedApi, drawingId, (id, value) => {
            if (cancelled || apiRef.current !== mountedApi) throw Error('画布已关闭，未保存旧编辑器的快照');
            return saveRef.current(id, value);
          }, () => {
            if (cancelled || apiRef.current !== mountedApi) throw Error('画布已关闭，不能继续修改');
            autosaveRef.current?.cancel();
          });
          reportReady();
        },
        handleKeyboardGlobally: false,
        autoFocus: false,
        langCode: 'zh-CN',
        UIOptions: { canvasActions: { saveToActiveFile: true, export: { saveFileToDisk: true } } },
        onChange: (elements, state) => {
          if (cancelled || !ready || state.isLoading) return;
          autosave(elements as unknown[], state as unknown as Record<string, unknown>);
        },
      }, React.createElement(mod.MainMenu, null,
        ...['LoadScene', 'SaveToActiveFile', 'Export', 'SaveAsImage', 'SearchMenu', 'ClearCanvas', 'ToggleTheme', 'ChangeCanvasBackground'].map(name =>
          React.createElement(mod.MainMenu.DefaultItems[name as 'LoadScene'], { key: name })),
      )));
      const onKeyDown = (event: KeyboardEvent): void => {
        if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') return;
        if (!(event.target instanceof Node) || !hostRef.current?.contains(event.target)) return;
        event.preventDefault();
        event.stopPropagation();
        autosave.cancel();
        const api = apiRef.current;
        if (!api) return;
        void Promise.resolve(saveRef.current(drawingId, {
          elements: api.getSceneElements(), appState: drawingDocumentState(api.getAppState()), files: api.getFiles?.(),
        })).then(() => toastRef.current.push({ kind: 'success', message: '绘图已保存', ttl: 1500 }))
          .catch((error: unknown) => toastRef.current.push({ kind: 'error',
            message: `保存绘图失败：${error instanceof Error ? error.message : String(error)}`, ttl: 3000 }));
      };
      window.addEventListener('keydown', onKeyDown, true);
      removeKeyDown = () => window.removeEventListener('keydown', onKeyDown, true);
    })().catch((error: unknown) => {
      if (!cancelled) toastRef.current.push({ kind: 'error',
        message: `加载绘图失败：${error instanceof Error ? error.message : String(error)}`, ttl: 3000 });
    });
    return () => {
      cancelled = true;
      clearTimeout(readinessTimer);
      autosave.cancel();
      if (autosaveRef.current === autosave) autosaveRef.current = null;
      removeKeyDown?.();
      apiRef.current = null;
      setAnnotationApi(null);
      engineRef.current = null;
      void window.todoList.drawing.canvasGone(drawingId);
      mountNode?.remove();
      // React forbids unmounting a nested root during its parent's commit.
      const oldRoot = root;
      if (oldRoot) setTimeout(() => oldRoot.unmount(), 0);
    };
  }, [drawingId, sceneLoaded, todoId]);

  return <div className={className} style={{ position: 'relative', display: 'flex', flexDirection: 'column',
    // 提示条要避开右下角的操作行，否则窄窗口下两者同一高度、提示条会盖住按钮。
    '--drawing-action-bottom': `${narrowActions ? 64 : 16}px` } as React.CSSProperties}>
    <div style={{ position: 'relative', flex: 1, minHeight: 0 }}>
    <div role="toolbar" aria-label="绘图操作" style={{ position: 'absolute', right: narrowActions ? 16 : 60, bottom: narrowActions ? 64 : 16, zIndex: 2, display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 6, maxWidth: 'calc(100% - 32px)' }}>
    {lastAiCheckpoint && <button type="button" aria-label="撤销 AI 修改" title="恢复最近一次 AI 修改前的绘图；已有后续编辑时不会覆盖"
      disabled={restoring || annotationMode}
      style={canvasActionStyle}
      onClick={() => {
        const api = apiRef.current, engine = engineRef.current;
        if (!api || !engine || restoring) return;
        setRestoring(true); applyingCountRef.current++; applyingRef.current = true;
        void (async () => {
          const context = await readLiveDrawingContext(api, drawingId);
          const result = await engine.execute({ kind: 'restore', drawingId, opId: crypto.randomUUID(), baseRevision: context.revision, checkpointId: lastAiCheckpoint });
          if (result.ok) { setLastAiCheckpoint(null); toastRef.current.push({ kind: 'success', message: '已撤销 AI 修改', ttl: 1500 }); }
          else toastRef.current.push({ kind: 'error', message: result.error ?? '撤销失败', ttl: 3000 });
        })().catch((cause: unknown) => toastRef.current.push({ kind: 'error', message: `撤销失败：${cause instanceof Error ? cause.message : String(cause)}`, ttl: 3000 }))
          .finally(() => { applyingCountRef.current--; applyingRef.current = applyingCountRef.current > 0; setRestoring(false); });
      }}><svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M9 14 4 9l5-5M4 9h9a7 7 0 0 1 0 14" /></svg>{restoring ? '正在撤销…' : '撤销 AI 修改'}</button>}
    <div className="drawing-inline-annotations" ref={setAnnotationControls} />
    <DocumentVersions todoId={todoId} fileName={decodeURIComponent(drawingId.split(':')[2] ?? '')} style={canvasActionStyle}
      versionPreview={DrawingVersionPreview}
      versionPanel={versionPanel}
      readDraftContent={readDraftContent}
      beforeCreate={async () => {
        const snapshot = readVersionScene();
        if (!snapshot) throw Error('画布正在加载或更新，请稍后重试');
        autosaveRef.current?.cancel();
        await saveRef.current(drawingId, snapshot);
        return JSON.stringify(snapshot);
      }} />
    <button type="button" aria-label="导出绘图 PNG" title="导出整张绘图为 PNG 图片"
      style={canvasActionStyle}
      onClick={() => {
        const api = apiRef.current;
        if (!api) return;
        void exportDrawingPng(api).then((image) => {
          const link = document.createElement('a');
          link.href = image.dataUrl;
          link.download = `${drawingId}.png`;
          link.click();
        }).catch((cause: unknown) => toastRef.current.push({ kind: 'error',
          message: `导出失败：${cause instanceof Error ? cause.message : String(cause)}`, ttl: 3000 }));
      }}><svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12m-4-4 4 4 4-4M4 16v5h16v-5" /></svg>导出 PNG</button>
    </div>
    {error && <div role="alert">绘图加载失败：{error}</div>}
    <div ref={hostRef} style={{ height: '100%', position: 'relative', zIndex: 0 }} aria-label="绘图画布" />
    <DrawingAnnotations key={drawingId} api={annotationApi} drawingId={drawingId} host={hostRef} onModeChange={setAnnotationMode} controls={annotationControls} />
    </div>
  </div>;
};

async function defaultSave(todoId: string, drawingId: string, scene: { elements?: unknown; appState?: unknown; files?: unknown }): Promise<void> {
  const result = await window.todoList.drawing.save(todoId, scene as never, drawingId);
  if (!result.ok) throw new Error(result.message ?? '绘图保存失败');
}

function debounced<T extends (...args: never[]) => unknown>(fn: T, ms: number): T & { cancel(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const callback = (...args: Parameters<T>): void => {
    clearTimeout(timer);
    timer = setTimeout(() => { timer = undefined; fn(...args); }, ms);
  };
  return Object.assign(callback, { cancel: () => { clearTimeout(timer); timer = undefined; } }) as T & { cancel(): void };
}
