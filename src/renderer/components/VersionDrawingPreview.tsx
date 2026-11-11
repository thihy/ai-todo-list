import { useEffect, useMemo, useRef, useState } from 'react';
import type { ExcalidrawImperativeAPI, ExcalidrawInitialDataState } from '@excalidraw/excalidraw/types';
import { drawingDocumentState } from '../drawing/scene-state';

export interface DrawingViewport {
  sourceId: string;
  scrollX: number;
  scrollY: number;
  zoom: number;
}

export function VersionDrawingPreview({ content, sourceId, viewport, onViewport }: {
  content: string;
  sourceId: string;
  viewport: DrawingViewport | null;
  onViewport?: (value: DrawingViewport) => void;
}) {
  const [Editor, setEditor] = useState<typeof import('@excalidraw/excalidraw')['Excalidraw'] | null>(null);
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const lastView = useRef('');
  const [error, setError] = useState('');
  const initial = useMemo(() => {
    try {
      const scene = JSON.parse(content);
      if (!Array.isArray(scene.elements)) return null;
      return { ...scene, appState: { ...drawingDocumentState(scene.appState ?? {}), viewModeEnabled: true }, scrollToContent: true } as ExcalidrawInitialDataState;
    } catch { return null; }
  }, [content]);
  useEffect(() => {
    let active = true;
    void import('@excalidraw/excalidraw').then(module => { if (active) setEditor(() => module.Excalidraw); })
      .catch(cause => { if (active) setError(String(cause)); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!api || !viewport || viewport.sourceId === sourceId) return;
    lastView.current = [viewport.scrollX, viewport.scrollY, viewport.zoom].join(',');
    api.updateScene({ appState: { scrollX: viewport.scrollX, scrollY: viewport.scrollY,
      zoom: { value: viewport.zoom as ReturnType<ExcalidrawImperativeAPI['getAppState']>['zoom']['value'] } } });
  }, [api, viewport, sourceId]);
  if (!initial || error) return <div role="alert">{error || '绘图版本内容无法读取'}</div>;
  return <div className="document-version-canvas" aria-label="版本绘图预览">
    {Editor ? <Editor initialData={initial} viewModeEnabled zenModeEnabled excalidrawAPI={setApi}
      UIOptions={{ canvasActions: { changeViewBackgroundColor: false, clearCanvas: false, export: false,
        loadScene: false, saveToActiveFile: false, saveAsImage: false } }}
      onChange={(_elements, state) => {
        const signature = [state.scrollX, state.scrollY, state.zoom.value].join(',');
        if (signature === lastView.current) return;
        lastView.current = signature;
        onViewport?.({ sourceId, scrollX: state.scrollX, scrollY: state.scrollY, zoom: state.zoom.value });
      }} /> : <p role="status">正在加载画布…</p>}
  </div>;
}
