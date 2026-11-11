import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { diffLines } from 'diff';
import type { DocumentVersion, DocumentVersionContent } from '../../shared/document-versions';
import { IconClose, IconHistory } from './icons';
import { MarkdownText } from './ai-ui';
import { VersionDrawingPreview, type DrawingViewport } from './VersionDrawingPreview';
import './document-versions.css';

export function DocumentVersions({ todoId, fileName, beforeCreate, labelled = false, style }: {
  todoId: string;
  fileName: string;
  beforeCreate: () => Promise<string>;
  labelled?: boolean;
  style?: CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="document-versions-trigger" style={style} title="版本" aria-label="版本"
      onClick={() => setOpen(true)}><IconHistory size={14} />{labelled && '版本'}</button>
    {open && <VersionDialog key={todoId + fileName} todoId={todoId} fileName={fileName}
      beforeCreate={beforeCreate} onClose={() => setOpen(false)} />}
  </>;
}

function VersionDialog({ todoId, fileName, beforeCreate, onClose }: {
  todoId: string; fileName: string; beforeCreate: () => Promise<string>; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [versions, setVersions] = useState<DocumentVersion[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [previewId, setPreviewId] = useState('');
  const [contents, setContents] = useState<DocumentVersionContent[]>([]);
  const [mode, setMode] = useState<'list' | 'create' | 'compare'>('list');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [sync, setSync] = useState(true);
  const [viewport, setViewport] = useState<DrawingViewport | null>(null);
  const [source, setSource] = useState(false);
  const drawing = fileName.toLowerCase().endsWith('.excalidraw');
  const title = fileName === 'progress.md' ? '进展' : fileName.replace(/\.(md|excalidraw)$/i, '');
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    void window.todoList.document.versionList({ todoId, fileName }).then(result => {
      if (!active) return;
      if (!result.ok) throw Error(result.message);
      setVersions(result.data);
      setPreviewId(current => current || result.data[0]?.id || '');
    }).catch(cause => { if (active) setError(String(cause.message ?? cause)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [todoId, fileName, revision]);
  const ids = mode === 'compare' ? selected.join(',') : previewId;
  useEffect(() => {
    let active = true;
    setContents([]);
    setError('');
    if (!ids) return;
    void Promise.all(ids.split(',').map(async id => {
      const result = await window.todoList.document.versionRead({ todoId, fileName, id });
      if (!result.ok) throw Error(result.message);
      return result.data;
    })).then(value => { if (active) setContents(value); })
      .catch(cause => { if (active) setError(String(cause.message ?? cause)); });
    return () => { active = false; };
  }, [todoId, fileName, ids, revision]);
  const create = async () => {
    if (busy || !name.trim()) return;
    setBusy(true);
    setError('');
    try {
      const expectedContent = await beforeCreate();
      const result = await window.todoList.document.versionCreate({ todoId, fileName, name, description, expectedContent });
      if (!result.ok) throw Error(result.message);
      setPreviewId(result.data.id);
      setRevision(value => value + 1);
      setName('');
      setDescription('');
      setMode('list');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally { setBusy(false); }
  };
  return <dialog ref={dialog} className={'document-versions-dialog' + (mode === 'create' ? ' is-create' : '')}
    aria-label={title + ' · 版本'} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    onKeyDown={event => event.stopPropagation()}>
    <header>
      <strong>{title} · {mode === 'create' ? '创建版本' : mode === 'compare' ? '版本对比' : '版本'}</strong>
      <div className="document-versions-actions">
        {mode === 'list' && <button type="button" onClick={() => { setError(''); setMode('create'); }}>创建版本</button>}
        {mode === 'compare' && <label><input type="checkbox" checked={sync} onChange={event => setSync(event.target.checked)} />{drawing ? '同步视图' : '同步滚动'}</label>}
        {mode !== 'list' && <button type="button" disabled={busy} onClick={() => setMode('list')}>返回版本列表</button>}
        <button type="button" aria-label="关闭版本" disabled={busy} onClick={onClose}><IconClose size={16} /></button>
      </div>
    </header>
    {error && <div role="alert" className="document-versions-error">{error}<button type="button" disabled={busy} onClick={() => setRevision(value => value + 1)}>重试读取</button></div>}
    {mode === 'create' ? <form onSubmit={event => { event.preventDefault(); void create(); }}>
      <label>版本名称<input autoFocus required value={name} disabled={busy} onChange={event => setName(event.target.value)} /></label>
      <label>版本说明<textarea rows={4} value={description} disabled={busy} onChange={event => setDescription(event.target.value)} /></label>
      <footer><button type="button" disabled={busy} onClick={() => setMode('list')}>取消</button>
        <button type="submit" className="primary" disabled={busy || !name.trim()}>{busy ? '正在创建…' : '创建版本'}</button></footer>
    </form> : <div className={'document-versions-body' + (mode === 'compare' ? ' is-compare' : '')}>
      {mode === 'list' && <aside>
        <div className="document-versions-list">
          {loading && <p role="status">正在读取版本…</p>}
          {!loading && !versions.length && <p>尚无版本。点击「创建版本」保存当前成果。</p>}
          {versions.map(version => <div key={version.id} className={previewId === version.id ? 'is-selected' : ''}>
            <input type="checkbox" aria-label={'选择版本 ' + version.name} checked={selected.includes(version.id)}
              disabled={selected.length === 2 && !selected.includes(version.id)}
              onChange={event => setSelected(current => event.target.checked ? [...current, version.id] : current.filter(id => id !== version.id))} />
            <button type="button" onClick={() => setPreviewId(version.id)}>
              <strong>{version.name}</strong><time>{new Date(version.createdAt).toLocaleString()}</time>
            </button>
          </div>)}
        </div>
        <footer><button type="button" disabled={selected.length !== 2} onClick={() => {
          setSelected(current => [...current].sort((a, b) => versions.find(v => v.id === a)!.createdAt - versions.find(v => v.id === b)!.createdAt));
          setViewport(null);
          setMode('compare');
        }}>对比所选版本</button></footer>
      </aside>}
      <section className="document-versions-content">
        {mode === 'compare' && <div className="document-versions-selectors">{selected.map((id, index) =>
          <select key={index} aria-label={index === 0 ? '左侧版本' : '右侧版本'} value={id} onChange={event => {
            setSelected(current => current.map((value, position) => position === index ? event.target.value : value));
            setViewport(null);
          }}>{versions.map(version => <option key={version.id} value={version.id} disabled={selected[1 - index] === version.id}>{version.name}</option>)}</select>
        )}</div>}
        {contents.length > 0 && (mode !== 'compare' || contents.length === 2) ? <>
          {mode === 'list' && <div className="document-versions-description"><strong>{contents[0]!.name}</strong><span>只读</span>
            <p>{contents[0]!.description}</p>
            {!drawing && <button type="button" onClick={() => setSource(value => !value)}>{source ? '查看内容' : '查看源码'}</button>}
          </div>}
          {drawing ? <div className="document-versions-drawings">{contents.map((version, index) =>
            <VersionDrawingPreview key={version.id} content={version.content} sourceId={String(index)}
              viewport={sync ? viewport : null} onViewport={sync ? setViewport : undefined} />
          )}</div> : mode === 'compare' ? <TextComparison left={contents[0]!.content} right={contents[1]!.content} sync={sync} />
            : <div className="document-versions-preview">{source ? <pre>{contents[0]!.content}</pre> : <MarkdownText text={contents[0]!.content} />}</div>}
        </> : ids && !error ? <p role="status">正在读取内容…</p> : null}
      </section>
    </div>}
  </dialog>;
}

function TextComparison({ left, right, sync }: { left: string; right: string; sync: boolean }) {
  const panes = useRef<Array<HTMLDivElement | null>>([]);
  const chunks = useMemo(() => diffLines(left, right), [left, right]);
  return <div className="document-versions-diff">{[0, 1].map(side => <div key={side} ref={node => { panes.current[side] = node; }}
    onScroll={event => {
      const other = panes.current[1 - side];
      if (sync && other && other.scrollTop !== event.currentTarget.scrollTop) other.scrollTop = event.currentTarget.scrollTop;
    }}>
    {chunks.map((chunk, index) => {
      const absent = side === 0 ? chunk.added : chunk.removed;
      const lines = chunk.value.split('\n');
      if (lines.at(-1) === '') lines.pop();
      return <pre key={index} className={absent ? 'is-absent' : chunk.added ? 'is-added' : chunk.removed ? 'is-removed' : ''}>
        {lines.map((line, number) => <div key={number}><span aria-hidden="true">{absent ? ' ' : chunk.added ? '+' : chunk.removed ? '−' : ' '}</span>{absent ? ' ' : line || ' '}</div>)}
      </pre>;
    })}
  </div>)}</div>;
}
