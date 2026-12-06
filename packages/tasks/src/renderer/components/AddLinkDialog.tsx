import React, { useEffect, useRef, useState } from 'react';
import { IconClose, IconDoc, IconExternal, IconFolder, IconLink } from '@ai-todo/app-ui';
import './file-dialog.css';
import { AppConnectionForm } from './app-links/AppConnectionForm';
import { DirectAppLinkForm } from './app-links/DirectAppLinkForm';
import type { AppLinkInput, DirectAppLinkInput, LocalLinkKind } from '@ai-todo/contracts';

export type LinkDraft = { url: string; title: string; description: string; appLink?: AppLinkInput; directAppLink?: DirectAppLinkInput; localKind?: LocalLinkKind };
export const AddLinkDialog: React.FC<{
  onCancel: () => void; onSave: (draft: LinkDraft) => Promise<void>; initialWebLink?: LinkDraft;
}> = ({ onCancel, onSave, initialWebLink }) => {
  const dialog = useRef<HTMLDialogElement>(null);
  const [kind, setKind] = useState<'web' | LocalLinkKind | 'app'>('web');
  const [appStep, setAppStep] = useState<'apps' | 'templates' | 'parameters'>('apps');
  const [showManualResult, setShowManualResult] = useState(false);
  const [drafts, setDrafts] = useState({
    web: initialWebLink ?? { url: '', title: '', description: '' },
    file: { url: '', title: '', description: '' },
    directory: { url: '', title: '', description: '' },
  });
  const [busy, setBusy] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const draftKind = kind === 'app' ? 'web' : kind;
  const draft = drafts[draftKind];
  const isLocal = kind === 'file' || kind === 'directory';
  const isDirectory = kind === 'directory';
  const update = (patch: Partial<LinkDraft>): void => setDrafts((old) => ({ ...old, [draftKind]: { ...draft, ...patch } }));
  useEffect(() => { dialog.current?.showModal(); }, []);
  const fetchMeta = async (): Promise<void> => {
    const url = draft.url.trim();
    if (initialWebLink || kind !== 'web' || !/^https?:\/\//i.test(url)) return;
    setFetching(true);
    try {
      const result = await window.todoList.link.fetchMeta(url);
      if (result.ok) setDrafts((old) => old.web.url.trim() !== url ? old : ({ ...old, web: {
        url: result.data.resolvedUrl || old.web.url, title: old.web.title || result.data.title || '',
        description: old.web.description || result.data.description || '',
      } }));
    } catch { /* Metadata is optional; the URL can still be saved. */ }
    finally { setFetching(false); }
  };
  const pick = async (): Promise<void> => {
    setBusy(true); setError(null);
    try {
      const localKind = isDirectory ? 'directory' : 'file';
      const result = await window.todoList.link.pickFile(localKind);
      if (!result.ok) throw new Error(result.message ?? '选择失败');
      if (result.data) update({ url: result.data.url, title: result.data.title, localKind: result.data.localKind });
    } catch (cause) { setError(cause instanceof Error ? cause.message : '选择失败'); }
    finally { setBusy(false); }
  };
  const save = async (): Promise<void> => {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const url = draft.url.trim();
      await onSave({ url, title: draft.title.trim(), description: draft.description.trim(), ...(isLocal ? { localKind: kind } : {}) });
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : '保存失败'); }
    finally { setBusy(false); }
  };
  const valid = isLocal ? draft.url.startsWith('file:') : /^https?:\/\/[^\s/]+/i.test(draft.url.trim());
  return <dialog ref={dialog} className={`file-dialog link-choice-dialog${kind === 'app' ? ' link-choice-dialog--app' : ''}${kind === 'app' && appStep === 'parameters' ? ' link-choice-dialog--parameters' : ''}`} aria-labelledby="add-link-title"
    onCancel={(event) => { event.preventDefault(); if (!busy) onCancel(); }}>
    <header className="file-dialog__header"><div><h2 id="add-link-title">{initialWebLink ? '编辑网页链接' : '添加链接'}</h2>{!initialWebLink && <p>保留资料入口，随时回到原处</p>}</div>
      <button type="button" className="file-dialog__close" aria-label="关闭" disabled={busy} onClick={onCancel}><IconClose size={17} /></button>
    </header>
    {!initialWebLink && (kind !== 'app' || appStep === 'apps') && <div className="link-choice-dialog__tabs" role="tablist" aria-label="链接类型">
      <button type="button" role="tab" aria-selected={kind === 'web'} disabled={busy} onClick={() => { setKind('web'); setError(null); }}><IconLink size={15} />网页链接</button>
      <button type="button" role="tab" aria-selected={kind === 'file'} disabled={busy} onClick={() => { setKind('file'); setError(null); }}><IconDoc size={15} />本地文件</button>
      <button type="button" role="tab" aria-selected={kind === 'directory'} disabled={busy} onClick={() => { setKind('directory'); setError(null); }}><IconFolder size={15} />本地目录</button>
      <button type="button" role="tab" aria-selected={kind === 'app'} disabled={busy} onClick={() => { setKind('app'); setError(null); }}><IconLink size={15} />应用链接</button>
    </div>}
    {!initialWebLink && <><div hidden={kind !== 'app' || appStep !== 'apps'} className="link-choice-dialog__app-actions">
      <DirectAppLinkForm onSave={onSave} busy={busy} setBusy={setBusy} setError={setError} showingResult={showManualResult} setShowingResult={setShowManualResult} />
    </div>
    <div hidden={kind !== 'app' || showManualResult} className="app-connection-host"><AppConnectionForm onSave={onSave} busy={busy} setBusy={setBusy} setError={setError} onStepChange={setAppStep} onCancel={onCancel} /></div></>}
    {kind !== 'app' && <>{kind === 'web' ? <label className="link-choice-dialog__field">网页地址
      <input autoFocus type="url" placeholder="https://example.com" value={draft.url} onChange={(event) => update({ url: event.target.value })} onBlur={() => void fetchMeta()} />
    </label> : <section className="link-choice-dialog__local">
      <span className="file-dialog__upload-mark">{isDirectory ? <IconFolder size={22} /> : <IconExternal size={22} />}</span>
      <strong>{draft.url ? draft.title || (isDirectory ? '已选择本地目录' : '已选择本地文件') : (isDirectory ? '链接到电脑中的目录' : '链接到电脑中的文件')}</strong>
      <span>{isDirectory ? '只保存引用，不复制或移动原目录' : '只保存引用，不复制或移动原文件'}</span>
      <button type="button" className="link-choice-dialog__pick" disabled={busy} onClick={() => void pick()}>{isDirectory ? '选择本地目录链接' : '选择本地文件链接'}</button>
      {draft.url && <span className="link-choice-dialog__path" title={draft.url}>{decodeURI(draft.url.replace(/^file:\/\//, ''))}</span>}
    </section>}
    <label className="link-choice-dialog__field">显示名称 <span>可选{fetching ? ' · 获取中…' : ''}</span>
      <input value={draft.title} onChange={(event) => update({ title: event.target.value })} placeholder={isLocal ? (isDirectory ? '默认使用目录名' : '默认使用文件名') : '默认使用网页标题'} />
    </label>
    <label className="link-choice-dialog__field">备注 <span>可选</span>
      <textarea rows={2} value={draft.description} onChange={(event) => update({ description: event.target.value })} placeholder="这份资料有什么用？" />
    </label>
    <footer className="link-choice-dialog__footer"><span>{isLocal ? '原文件或目录移动或删除后，链接将失效' : '点击链接会在浏览器中打开'}</span>
      <button type="button" className="file-dialog__primary" disabled={busy || !valid} onClick={() => void save()}>{busy ? '处理中…' : '保存'}</button>
    </footer></>}
    {error && <p className="file-dialog__error" role="alert">{error}</p>}
  </dialog>;
};
