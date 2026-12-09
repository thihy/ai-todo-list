import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getCommonBounds, CaptureUpdateAction } from '@excalidraw/excalidraw';
import type { MinimalExcalidrawApi } from './apply.js';
import { readLiveDrawingContext } from './live-context.js';
import { annotationPrompt, annotationStorageKey, DRAWING_AI_SUBMIT_EVENT, loadDrawingAnnotations, type DrawingAnnotation } from './annotations.js';
import type { ExternalAiSubmitDetail } from '@ai-todo/contracts';
import { IconChevronDown, IconClose, IconPencil, IconSend } from '@ai-todo/app-ui';
import './drawing-annotations.css';

type Selection = { ids: string[]; versions: Record<string, number>; bounds: [number, number, number, number]; width: number; height: number };
const selectionKey = (ids: string[]) => [...ids].sort().join('\0');

export function DrawingAnnotations({ api, drawingId, host, onModeChange, controls }: { api: MinimalExcalidrawApi | null; drawingId: string; host: React.RefObject<HTMLDivElement | null>; onModeChange: (enabled: boolean) => void; controls: HTMLElement | null }) {
  const [enabled, setEnabled] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const editingTarget = useRef<string[] | null>(null);
  const storageKey = annotationStorageKey(drawingId);
  const [annotations, setAnnotations] = useState<DrawingAnnotation[]>(() => { try { return loadDrawingAnnotations(localStorage.getItem(storageKey)); } catch { return []; } });
  const annotationsRef = useRef(annotations); annotationsRef.current = annotations;
  const [collapsedSelection, setCollapsedSelection] = useState('');
  const [expanded, setExpanded] = useState(false), [submitting, setSubmitting] = useState(false), [notice, setNotice] = useState('');
  const submittingRef = useRef(submitting); submittingRef.current = submitting;
  useEffect(() => { onModeChange(enabled); return () => onModeChange(false); }, [enabled, onModeChange]);
  useEffect(() => { try { localStorage.setItem(storageKey, JSON.stringify(annotations)); } catch { setNotice('草稿暂存失败，请在关闭画布前提交或复制标注。'); } }, [annotations, storageKey]);
  useEffect(() => {
    if (!api || !enabled) { setSelection(null); return; }
    setExpanded(true); setPanelOpen(false);
    api.updateScene({ appState: { viewModeEnabled: true, selectedElementIds: {} }, captureUpdate: CaptureUpdateAction.NEVER });
    editingTarget.current = null;
    let signature = '';
    const read = () => {
      const state = api.getAppState(), box = host.current?.getBoundingClientRect();
      const elements = api.getSceneElements() as Array<{ id: string; version?: number }>;
    const selected = state.selectedElementIds as Record<string, boolean> | undefined;
      const values = elements.filter(element => editingTarget.current ? editingTarget.current.includes(element.id) : selected?.[element.id]);
      let next: Selection | null = null;
      if (box && values.length && !state.isLoading && !state.isDragging && !state.isResizing && !state.isRotating && !state.editingTextElement) {
        const bounds = getCommonBounds(values as never, new Map(elements.map(element => [element.id, element])) as never);
        const zoom = (state.zoom as { value?: number })?.value ?? 1;
        const offsetX = 0, offsetY = 0;
        const scrollX = Number(state.scrollX ?? 0), scrollY = Number(state.scrollY ?? 0);
        next = { ids: values.map(element => element.id), versions: Object.fromEntries(values.map(element => [element.id, element.version ?? 0])),
          bounds: [(bounds[0] + scrollX) * zoom + offsetX, (bounds[1] + scrollY) * zoom + offsetY, (bounds[2] + scrollX) * zoom + offsetX, (bounds[3] + scrollY) * zoom + offsetY], width: box.width, height: box.height };
      }
      const serialized = JSON.stringify(next);
      if (serialized !== signature) { signature = serialized; setSelection(next); }
    };
    const off = api.onChange?.(read); const observer = new ResizeObserver(read);
    const element = host.current;
    const unlock = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key === 'Escape' && !submittingRef.current) setEnabled(false);
    };
    let start: { x: number; y: number } | null = null;
    let space = false;
    const keyboard = (event: KeyboardEvent) => {
      if (event.target instanceof Element && event.target.closest('textarea,input')) return;
      if (event.code === 'Space') space = event.type === 'keydown';
      unlock(event);
      if (!['Space', 'Escape', 'Tab', 'ShiftLeft', 'ShiftRight'].includes(event.code)) {
        event.preventDefault(); event.stopImmediatePropagation();
      }
    };
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || space) return;
      if (!(event.target instanceof HTMLCanvasElement)) {
        event.preventDefault(); event.stopImmediatePropagation(); return;
      }
      start = { x: event.clientX, y: event.clientY };
      event.preventDefault(); event.stopImmediatePropagation();
      element?.setPointerCapture(event.pointerId);
    };
    const up = (event: PointerEvent) => {
      if (!start) return;
      const origin = start; start = null;
      event.preventDefault(); event.stopImmediatePropagation();
      if (element?.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId);
      const state = api.getAppState();
      const box = element?.getBoundingClientRect();
      if (!box) return;
      const zoom = (state.zoom as { value?: number })?.value ?? 1;
      const x = (value: number) => (value - box.left) / zoom - Number(state.scrollX ?? 0);
      const y = (value: number) => (value - box.top) / zoom - Number(state.scrollY ?? 0);
      const isClick = Math.hypot(event.clientX - origin.x, event.clientY - origin.y) < 5;
      const all = api.getSceneElements() as Array<{ id: string; type?: string; isDeleted?: boolean }>;
      const map = new Map(all.map(value => [value.id, value]));
      const targets = all.filter(value => {
        if (value.isDeleted) return false;
        const [left, top, right, bottom] = getCommonBounds([value] as never, map as never);
        return isClick
          ? x(event.clientX) >= left - 5 / zoom && x(event.clientX) <= right + 5 / zoom && y(event.clientY) >= top - 5 / zoom && y(event.clientY) <= bottom + 5 / zoom
          : left >= Math.min(x(origin.x), x(event.clientX)) && right <= Math.max(x(origin.x), x(event.clientX)) && top >= Math.min(y(origin.y), y(event.clientY)) && bottom <= Math.max(y(origin.y), y(event.clientY));
      });
      const foreground = targets.filter(value => value.type !== 'frame' && value.type !== 'magicframe');
      const ids = (isClick ? (foreground.length ? foreground : targets).slice(-1) : targets).map(value => value.id);
      editingTarget.current = event.shiftKey ? [...new Set([...(editingTarget.current ?? []), ...ids])] : ids;
      if (ids.length) setPanelOpen(true);
      setCollapsedSelection(''); read();
    };
    if (element) {
      observer.observe(element);
      element.addEventListener('pointerdown', down, true);
      element.addEventListener('pointerup', up, true);
      element.addEventListener('keydown', keyboard, true);
      element.addEventListener('keyup', keyboard, true);
    }
    read();
    return () => {
      off?.(); observer.disconnect();
      element?.removeEventListener('pointerdown', down, true);
      element?.removeEventListener('pointerup', up, true);
      element?.removeEventListener('keydown', keyboard, true);
      element?.removeEventListener('keyup', keyboard, true);
      api.updateScene({ appState: { viewModeEnabled: false, selectedElementIds: {} }, captureUpdate: CaptureUpdateAction.NEVER });
    };
  }, [api, host, enabled]);
  const key = selection ? selectionKey(selection.ids) : '';
  const active = annotations.find(annotation => selectionKey(annotation.elementIds) === key);
  const pending = annotations.filter(annotation => annotation.text.trim());
  const updateText = (value: string) => {
    if (!selection) return;
    if (!active && annotationsRef.current.length >= 50) { setNotice('最多暂存 50 条标注，请先提交或删除部分标注。'); return; }
    setNotice('');
    const draftId = active?.id ?? crypto.randomUUID();
    setAnnotations(previous => {
      const existing = previous.find(annotation => selectionKey(annotation.elementIds) === key);
      const next = { id: existing?.id ?? draftId, elementIds: selection.ids, versions: selection.versions, text: value };
      return existing ? previous.map(annotation => annotation.id === existing.id ? next : annotation) : [...previous, next];
    });
  };
  const highlight = (annotation: DrawingAnnotation) => {
    if (!api) return;
    editingTarget.current = null;
    const elements = api.getSceneElements() as Array<{ id: string }>;
    const targets = elements.filter(element => annotation.elementIds.includes(element.id));
    if (targets.length !== annotation.elementIds.length) { setNotice('这条标注的部分目标已删除，请修改或删除标注。'); return; }
    api.updateScene({ appState: { selectedElementIds: Object.fromEntries(targets.map(element => [element.id, true])) }, captureUpdate: CaptureUpdateAction.NEVER });
    api.scrollToContent?.(targets); setCollapsedSelection('');
  };
  const submit = async () => {
    if (!api || !pending.length || submitting) return;
    setSubmitting(true); setNotice('正在提交标注…');
    try {
      const batch = [...pending]; const prompt = annotationPrompt(drawingId, batch, await readLiveDrawingContext(api, drawingId));
      await new Promise<void>((resolve, reject) => {
        const detail: ExternalAiSubmitDetail = { intent: 'chat', requestId: crypto.randomUUID(), prompt, images: [],
          onAdmitted: () => {
            editingTarget.current = null;
            const sent = new Set(batch.map(annotation => annotation.id));
            const remaining = annotationsRef.current.filter(annotation => !sent.has(annotation.id));
            try { localStorage.setItem(storageKey, JSON.stringify(remaining)); } catch { /* In-memory drafts remain authoritative. */ }
            setAnnotations(remaining); resolve();
          }, onRejected: message => reject(Error(message)) };
        window.dispatchEvent(new CustomEvent(DRAWING_AI_SUBMIT_EVENT, { detail }));
      });
      setNotice(`已提交 ${batch.length} 条标注，已恢复编辑。`); setEnabled(false); setPanelOpen(false); setExpanded(false); setCollapsedSelection(key);
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : '提交失败，标注已保留。'); }
    finally { setSubmitting(false); }
  };
  return <div className="drawing-annotations" aria-label="绘图 AI 标注">
    {controls && createPortal(<>{enabled && <span className="drawing-annotation-mode-notice" title="点选或拖动框选 · Shift 多选 · 空格拖动平移">画布只读</span>}{enabled && <button type="button" className="drawing-annotation-toggle" aria-label={panelOpen ? '收起标注面板' : '展开标注面板'} onClick={() => setPanelOpen(value => !value)}>标注面板 · {pending.length}</button>}<button type="button" className={'drawing-annotation-toggle' + (enabled ? ' is-active' : '')} aria-label="标注模式" aria-pressed={enabled} disabled={!api || submitting} onClick={() => setEnabled(value => !value)}><IconPencil size={16} />{enabled ? '标注中' : '标注'}</button></>, controls)}
    {enabled && selection && <div className="drawing-annotation-target" style={{ left: selection.bounds[0] - 3, top: selection.bounds[1] - 3, width: selection.bounds[2] - selection.bounds[0] + 6, height: selection.bounds[3] - selection.bounds[1] + 6 }} />}
    {enabled && panelOpen && <aside className="drawing-annotation-panel">
    <header><strong>AI 标注 · {pending.length}</strong><button type="button" aria-label="退出标注" disabled={submitting} onClick={() => setEnabled(false)}><IconClose size={16} /></button></header>
    {!selection && <p className="muted">请选择画布中的元素，填写修改要求。</p>}
    {selection && <section className="drawing-annotation-composer" aria-label="选区 AI 标注">
      <header><button type="button" onClick={() => setCollapsedSelection(collapsedSelection === key ? '' : key)} aria-expanded={collapsedSelection !== key}>AI 标注 <span>· {selection.ids.length} 个元素</span></button><button type="button" aria-label="收起标注输入" title="收起标注输入" onClick={() => setCollapsedSelection(key)}><IconClose size={14} /></button></header>
      {collapsedSelection !== key && <><textarea aria-label="AI 标注内容" placeholder="想怎么修改这些元素？" value={active?.text ?? ''} disabled={submitting} maxLength={4000} onFocus={() => { editingTarget.current = selection.ids; }} onChange={event => updateText(event.target.value)} onKeyDown={event => {
        event.stopPropagation(); if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') { event.preventDefault(); if (!submitting) setEnabled(false); }
        if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); if (active?.text.trim()) { setCollapsedSelection(key); setNotice('标注已暂存，可继续选择其他元素。'); } }
      }} /><footer><span>Enter 暂存 · Shift+Enter 换行</span><button type="button" disabled={!active?.text.trim() || submitting} onClick={() => { setCollapsedSelection(key); setNotice('标注已暂存，可继续选择其他元素。'); }}>暂存</button></footer></>}
    </section>}
    {pending.length > 0 && <section className="drawing-annotation-batch" aria-label="待提交标注">
      <header><button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>标注 <strong>{pending.length}</strong> <IconChevronDown size={14} style={{ transform: expanded ? 'rotate(180deg)' : undefined }} /></button></header>
      {expanded && <ol>{pending.map((annotation, index) => <li key={annotation.id}><div><button type="button" onClick={() => highlight(annotation)} title="定位并选中标注元素">{index + 1} · {annotation.elementIds.length} 个元素</button><button type="button" disabled={submitting} aria-label={`删除标注 ${index + 1}`} onClick={() => setAnnotations(previous => previous.filter(item => item.id !== annotation.id))}><IconClose size={14} /></button></div><textarea aria-label={`编辑标注 ${index + 1}`} maxLength={4000} disabled={submitting} value={annotation.text} onChange={event => setAnnotations(previous => previous.map(item => item.id === annotation.id ? { ...item, text: event.target.value } : item))} /></li>)}</ol>}
    </section>}
    <footer className="drawing-annotation-panel-footer"><button type="button" aria-label="提交给 AI" className="drawing-annotation-submit" disabled={!pending.length || submitting} onClick={() => void submit()}><IconSend size={16} />{submitting ? "正在提交…" : `提交给 AI（${pending.length}）`}</button></footer>
    <button type="button" disabled={submitting} onClick={() => setEnabled(false)}>退出标注并保留草稿</button>
    </aside>}
    {notice && <div className="drawing-annotation-notice" role="status" aria-live="polite">{notice}<button type="button" aria-label="关闭标注提示" onClick={() => setNotice('')}><IconClose size={14} /></button></div>}
  </div>;
}
