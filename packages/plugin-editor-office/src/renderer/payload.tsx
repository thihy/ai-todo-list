import { useEffect, useRef, useState } from 'react';
import { AI_SUBMIT_EVENT, type ExternalAiSubmitDetail } from '@ai-todo/contracts';
import type { DocumentEditorPayload, DocumentEditorProps } from '@ai-todo/app-ui';
import { IconClose, IconPencil, IconSend } from '@ai-todo/app-ui';
import {
  hasOfficeAnnotationTarget,
  isOfficeAnnotationTarget,
  loadOfficeAnnotations,
  officeAnnotationPrompt,
  officeAnnotationStorageKey,
  type OfficeAnnotation,
  type OfficeAnnotationTarget,
} from './office-annotations.js';
import './office-annotations.css';
import './office-editor.css';

interface OfficeWebViewElement extends HTMLElement {
  src: string;
  partition: string;
  executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>;
}

interface OfficeAnnotationBridge {
  readonly readTarget: () => OfficeAnnotationTarget | null;
}

let officeEditorLeases = 0;
let closeOfficeTimer: ReturnType<typeof setTimeout> | undefined;
type OfficeOpenResult = Awaited<ReturnType<typeof window.todoList.document.openOffice>>;
const officeGuestRequests = new Map<string, Promise<OfficeOpenResult>>();

function retainOfficeEditor(): () => void {
  officeEditorLeases++;
  if (closeOfficeTimer) {
    clearTimeout(closeOfficeTimer);
    closeOfficeTimer = undefined;
  }
  return () => {
    officeEditorLeases = Math.max(0, officeEditorLeases - 1);
    if (officeEditorLeases > 0) return;
    // Defer one tick so React StrictMode and normal/fullscreen handoffs can
    // remount the next Office editor before the previous session is closed.
    closeOfficeTimer = setTimeout(() => {
      closeOfficeTimer = undefined;
      if (officeEditorLeases === 0) void window.todoList.document.closeOffice();
    }, 0);
  };
}

declare global {
  interface Window {
    openDeskOfficeAnnotation?: OfficeAnnotationBridge;
  }
}

function readAnnotationTarget(webview: OfficeWebViewElement | null) {
  return webview?.executeJavaScript('window.openDeskOfficeAnnotation?.readTarget()', false);
}

function OfficeDocumentView({ todoId, fileName }: DocumentEditorProps) {
  const [guest, setGuest] = useState<{ src: string; partition: string }>();
  const [error, setError] = useState<string>();
  const [enabled, setEnabled] = useState(false);
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const webviewRef = useRef<OfficeWebViewElement | null>(null);
  const webviewHostRef = useRef<HTMLDivElement>(null);
  const storageKey = officeAnnotationStorageKey(todoId, fileName ?? '');
  const [annotations, setAnnotations] = useState<OfficeAnnotation[]>([]);
  const annotationsRef = useRef(annotations);
  annotationsRef.current = annotations;

  useEffect(() => {
    if (!fileName) return;
    let active = true;
    const requestKey = `${todoId}\0${fileName}`;
    let request = officeGuestRequests.get(requestKey);
    if (!request) {
      request = window.todoList.document.openOffice(todoId, fileName);
      officeGuestRequests.set(requestKey, request);
    }
    void request.then(result => {
      if (!active) return;
      if (result.ok) setGuest(result.data);
      else {
        officeGuestRequests.delete(requestKey);
        setError(result.message ?? '无法打开 Office 文档');
      }
    }).catch(cause => {
      officeGuestRequests.delete(requestKey);
      if (active) setError(String(cause));
    });
    return () => { active = false; };
  }, [todoId, fileName]);

  useEffect(() => retainOfficeEditor(), []);

  useEffect(() => {
    try { setAnnotations(loadOfficeAnnotations(localStorage.getItem(storageKey))); }
    catch { setAnnotations([]); }
  }, [storageKey]);

  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(annotations)); }
    catch { setNotice('草稿暂存失败，请在关闭页面前提交或复制标注。'); }
  }, [annotations, storageKey]);

  useEffect(() => {
    const host = webviewHostRef.current;
    if (!guest || !host) return;
    // React must not diff the webview node. Annotation/panel state changes
    // re-render this component frequently; letting React update the custom
    // element can reload the guest and steal spreadsheet focus mid-selection.
    const webview = document.createElement('webview') as OfficeWebViewElement;
    webview.className = 'office-document-editor';
    webview.setAttribute('aria-label', 'Office 编辑器');
    webview.partition = guest.partition;
    webview.src = guest.src;
    host.replaceChildren(webview);
    webviewRef.current = webview;
    return () => {
      if (webviewRef.current === webview) webviewRef.current = null;
      webview.remove();
    };
  }, [guest?.src, guest?.partition]);

  useEffect(() => {
    if (!enabled) {
      setDraft('');
      setNotice('');
    }
  }, [enabled]);

  const addAnnotation = async () => {
    const text = draft.trim();
    if (!text || !guest || submitting) return;
    setSubmitting(true);
    try {
      const target = await readAnnotationTarget(webviewRef.current);
      const isWord = !!target && isOfficeAnnotationTarget(target) && target.format === 'word';
      if (!target || !isOfficeAnnotationTarget(target) || !hasOfficeAnnotationTarget(target)) {
        setNotice(isWord
          ? '请在 Word 中选中要标注的内容。'
          : '没有可识别的 GenOffice 选区，请先在编辑器中选中目标。');
        return;
      }
      if (annotationsRef.current.length >= 50) {
        setNotice('最多暂存 50 条标注，请先提交或删除部分标注。');
        return;
      }
      setAnnotations(previous => [...previous, {
        id: crypto.randomUUID(),
        text,
        target,
      }]);
      setDraft('');
      setNotice('标注已暂存，可继续选择其他内容。');
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : '读取选区失败，请稍后重试。');
    } finally {
      setSubmitting(false);
    }
  };

  const submit = async () => {
    const pending = annotations.filter(annotation => annotation.text.trim());
    if (!pending.length || submitting) return;
    setSubmitting(true);
    try {
      const prompt = officeAnnotationPrompt(pending, fileName ?? '');
      await new Promise<void>((resolve, reject) => {
        const detail: ExternalAiSubmitDetail = {
          intent: 'chat',
          prompt,
          images: [],
          requestId: crypto.randomUUID(),
          onAdmitted: () => {
            const sent = new Set(pending.map(annotation => annotation.id));
            const remaining = annotationsRef.current.filter(annotation => !sent.has(annotation.id));
            try { localStorage.setItem(storageKey, JSON.stringify(remaining)); } catch { /* The in-memory draft remains authoritative. */ }
            setAnnotations(remaining);
            resolve();
          },
          onRejected: message => reject(new Error(message)),
        };
        window.dispatchEvent(new CustomEvent<ExternalAiSubmitDetail>(AI_SUBMIT_EVENT, { detail }));
      });
      setEnabled(false);
      setNotice('');
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : '提交失败，标注已保留。');
    } finally {
      setSubmitting(false);
    }
  };

  if (error) return <div className="office-document-editor__status" role="alert">{error}</div>;
  if (!guest) return <div className="office-document-editor__status" role="status">正在加载 Office 编辑器…</div>;
  const pending = annotations.filter(annotation => annotation.text.trim());

  return (
    <div className="office-document-editor-shell">
      <div ref={webviewHostRef} className="office-document-editor-host" />
      <div className="office-annotation-controls">
        <button
          type="button"
          className={`office-annotation-toggle${enabled ? ' is-active' : ''}`}
          aria-pressed={enabled}
          disabled={!guest || submitting}
          onClick={() => setEnabled(value => !value)}
        >
          <IconPencil size={16} />
          {enabled ? '标注中' : '标注'}
        </button>
      </div>
      {enabled && (
        <aside className="office-annotation-panel" aria-label="Office AI 标注">
          <header>
            <strong>AI 标注 · {pending.length}</strong>
            <button type="button" aria-label="退出标注" disabled={submitting} onClick={() => setEnabled(false)}>
              <IconClose size={16} />
            </button>
          </header>
          <textarea
            aria-label="AI 标注内容"
            placeholder="先在 Office 中选择目标，再填写修改要求。"
            value={draft}
            disabled={submitting}
            maxLength={4000}
            onChange={event => { setDraft(event.target.value); setNotice(''); }}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Escape') { event.preventDefault(); if (!submitting) setEnabled(false); }
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                void addAnnotation();
              }
            }}
          />
          <footer>
            <span>Enter 暂存 · Shift+Enter 换行</span>
            <button type="button" disabled={!draft.trim() || submitting} onClick={() => void addAnnotation()}>暂存</button>
          </footer>
          {pending.length > 0 && (
            <ol aria-label="待提交 Office 标注">
              {pending.map((annotation, index) => (
                <li key={annotation.id}>
                  <div>
                    <span>{index + 1} · {annotation.target.format}</span>
                    <button
                      type="button"
                      disabled={submitting}
                      aria-label={`删除标注 ${index + 1}`}
                      onClick={() => setAnnotations(previous => previous.filter(item => item.id !== annotation.id))}
                    >
                      <IconClose size={14} />
                    </button>
                  </div>
                  <textarea
                    aria-label={`编辑标注 ${index + 1}`}
                    maxLength={4000}
                    disabled={submitting}
                    value={annotation.text}
                    onChange={event => setAnnotations(previous => previous.map(item =>
                      item.id === annotation.id ? { ...item, text: event.target.value } : item
                    ))}
                  />
                </li>
              ))}
            </ol>
          )}
          <div className="office-annotation-submit-row">
            <button
              type="button"
              aria-label="提交给 AI"
              disabled={!pending.length || submitting}
              onClick={() => void submit()}
            >
              <IconSend size={16} />
              {submitting ? '正在提交...' : `提交给 AI（${pending.length}）`}
            </button>
          </div>
        </aside>
      )}
      {notice && (
        <div className="office-annotation-notice" role="status" aria-live="polite">
          {notice}
          <button type="button" aria-label="关闭标注提示" onClick={() => setNotice('')}>
            <IconClose size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

export const documentPlugin = {
  Editor: OfficeDocumentView,
  managesContent: true,
  retainOnTabSwitch: true,
  beforeExit: () => {
    officeGuestRequests.clear();
    return window.todoList.document.closeOffice();
  },
} satisfies DocumentEditorPayload;
