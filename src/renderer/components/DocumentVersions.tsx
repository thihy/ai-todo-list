import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { diffLines } from 'diff';
import type { DocumentVersion, DocumentVersionContent, DocumentVersionWorkingCopy } from '../../shared/document-versions';
import { WORKING_COPY_VERSION } from '../../shared/document-versions';
import { IconClose, IconHistory } from './icons';
import { MarkdownText } from './ai-ui';
import { VersionDrawingPreview, type DrawingViewport } from './VersionDrawingPreview';
import './document-versions.css';

/** 版本面板。
 *
 *  版本记录住在文档里（Markdown 文件尾部的注释块 / 绘图顶层字段），这里读的是
 *  那份账本；某个版本的正文来自 Git 历史 —— 文档不存正文副本。
 */
export function DocumentVersions({ todoId, fileName, beforeCreate, style }: {
  todoId: string;
  fileName: string;
  beforeCreate: () => Promise<string>;
  style?: CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  return <>
    {/* 工具栏里只放图标 —— 可见文字会把本来就密的工具栏挤宽。
        悬停提示和读屏念的都是全名「版本历史」。 */}
    <button type="button" className="document-versions-trigger" style={style} title="版本历史" aria-label="版本历史"
      onClick={() => setOpen(true)}><IconHistory size={14} /></button>
    {open && <VersionDialog key={todoId + fileName} todoId={todoId} fileName={fileName}
      beforeCreate={beforeCreate} onClose={() => setOpen(false)} />}
  </>;
}

function VersionDialog({ todoId, fileName, beforeCreate, onClose }: {
  todoId: string;
  fileName: string;
  beforeCreate: () => Promise<string>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [versions, setVersions] = useState<DocumentVersion[]>([]);
  const [workingCopy, setWorkingCopy] = useState<DocumentVersionWorkingCopy | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [previewVersion, setPreviewVersion] = useState<number | null>(null);
  const [contents, setContents] = useState<DocumentVersionContent[]>([]);
  const [mode, setMode] = useState<'list' | 'create' | 'compare'>('list');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');
  // 冲突的补救动作跟别的失败不一样：得先「重新载入文档」，
  // 所以错误区不能给「重试读取」这种没有用的按钮。
  const [conflict, setConflict] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [sync, setSync] = useState(true);
  const [viewport, setViewport] = useState<DrawingViewport | null>(null);
  const [source, setSource] = useState(false);
  const drawing = fileName.toLowerCase().endsWith('.excalidraw');
  const title = fileName === 'progress.md' ? '进展' : fileName.replace(/\.(md|excalidraw)$/i, '');
  // 版本号在文档内自动累加，不让用户手填。
  const nextVersion = versions.reduce((max, version) => Math.max(max, version.version), 0) + 1;
  // 面板里的一项：版本记录，或当前工作副本（没改过就没有）。
  const entries = useMemo(() => [
    ...(workingCopy ? [{ ...workingCopy, workingCopy: true }] : []),
    ...versions.map(version => ({ ...version, workingCopy: false })),
  ], [versions, workingCopy]);
  const entryLabel = (version: number): string =>
    version === WORKING_COPY_VERSION ? '工作副本' : 'v' + version;

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    void window.todoList.document.versionList({ todoId, fileName }).then(result => {
      if (!active) return;
      if (!result.ok) throw Error(result.message);
      setVersions(result.data.versions);
      setWorkingCopy(result.data.workingCopy);
      // 默认预览当前工作副本（有改动时它就是最新的状态），否则预览最新版本。
      setPreviewVersion(current => current ?? result.data.workingCopy?.version ?? result.data.versions[0]?.version ?? null);
    }).catch(cause => { if (active) { setConflict(false); setError(String(cause.message ?? cause)); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [todoId, fileName, revision]);
  const ids = mode === 'compare' ? selected.join(',') : previewVersion == null ? '' : String(previewVersion);
  useEffect(() => {
    let active = true;
    setContents([]);
    setError('');
    setConflict(false);
    if (!ids) return;
    void Promise.all(ids.split(',').map(async raw => {
      const result = await window.todoList.document.versionRead({ todoId, fileName, version: Number(raw) });
      if (!result.ok) throw Error(result.message);
      return result.data;
    })).then(value => { if (active) setContents(value); })
      .catch(cause => { if (active) setError(String(cause.message ?? cause)); });
    return () => { active = false; };
  }, [todoId, fileName, ids, revision]);
  // 恢复到某个版本：把那一刻的正文写回文档。版本正文来自 Git 提交，
  // 写回时版本记录块原样保留（document.write 会把记录拼回去）。
  const restore = async (version: number, content: string) => {
    if (busy) return;
    if (!window.confirm(`恢复到 v${version}？当前未保存的内容会被覆盖。`)) return;
    setBusy(true);
    setError('');
    try {
      const result = await window.todoList.document.write(todoId, fileName, content);
      if (!result.ok) throw Error(result.message);
      setRevision(value => value + 1);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally { setBusy(false); }
  };
  const create = async () => {
    if (busy || !description.trim()) return;
    setBusy(true);
    setError('');
    setConflict(false);
    try {
      const expectedContent = await beforeCreate();
      const result = await window.todoList.document.versionCreate({ todoId, fileName, description, expectedContent });
      // 失败也要带上错误码：渲染层靠 code 分辨「冲突」和别的失败。
      if (!result.ok) throw Object.assign(Error(result.message), { code: result.code });
      setPreviewVersion(result.data.version);
      setRevision(value => value + 1);
      setDescription('');
      setMode('list');
    } catch (cause) {
      // 版本冲突跟别的失败不一样：补救动作是「重新载入文档」，不是「重试读取」。
      const isConflict = (cause as { code?: string }).code === 'version_conflict';
      setConflict(isConflict);
      setError(isConflict
        ? '文档已被其他途径修改，磁盘上的内容已经不是你看到的这一版。'
        : cause instanceof Error ? cause.message : String(cause));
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
    {error && <div role="alert" className="document-versions-error">{error}
      {/* 冲突靠「重新载入」解决，重试读取没有意义；给一条明确的出路。 */}
      {conflict
        ? <span className="document-versions-error-hint">请关闭此面板，在文档工具栏点「重新扫描」重新载入后，再创建版本。</span>
        : <button type="button" disabled={busy} onClick={() => setRevision(value => value + 1)}>重试读取</button>}
    </div>}
    {mode === 'create' ? <form onSubmit={event => { event.preventDefault(); void create(); }}>
      <label>版本描述<textarea autoFocus required rows={4} value={description} disabled={busy} onChange={event => setDescription(event.target.value)} /></label>
      <p className="document-versions-hint">将记录为 v{nextVersion}，时间由系统写入。</p>
      <footer><button type="button" disabled={busy} onClick={() => setMode('list')}>取消</button>
        <button type="submit" className="primary" disabled={busy || !description.trim()}>{busy ? '正在创建…' : '创建版本'}</button></footer>
    </form> : <div className={'document-versions-body' + (mode === 'compare' ? ' is-compare' : '')}>
      {mode === 'list' && <aside>
        <div className="document-versions-list">
          {loading && <p role="status">正在读取版本…</p>}
          {!loading && !entries.length && <p>尚无版本。点击「创建版本」记录当前成果。</p>}
          {entries.map(entry => <div key={entry.version} className={previewVersion === entry.version ? 'is-selected' : ''}>
            <input type="checkbox" aria-label={'选择' + entryLabel(entry.version)} checked={selected.includes(entry.version)}
              disabled={selected.length === 2 && !selected.includes(entry.version)}
              onChange={event => setSelected(current => event.target.checked ? [...current, entry.version] : current.filter(value => value !== entry.version))} />
            <button type="button" onClick={() => setPreviewVersion(entry.version)}>
              <strong>{entryLabel(entry.version)}</strong><time>{new Date(entry.createdAt).toLocaleString()}</time>
              {entry.workingCopy
                ? <span className="document-versions-note">相对最新版本有改动</span>
                : entry.description && <span className="document-versions-note">{entry.description}</span>}
            </button>
          </div>)}
        </div>
        <footer><button type="button" disabled={selected.length !== 2} onClick={() => {
          setSelected(current => [...current].sort((a, b) => entries.find(v => v.version === a)!.createdAt - entries.find(v => v.version === b)!.createdAt));
          setViewport(null);
          setMode('compare');
        }}>对比所选版本</button></footer>
      </aside>}
      <section className="document-versions-content">
        {mode === 'compare' && <div className="document-versions-selectors">{selected.map((value, index) =>
          <select key={index} aria-label={index === 0 ? '左侧版本' : '右侧版本'} value={value} onChange={event => {
            setSelected(current => current.map((entry, position) => position === index ? Number(event.target.value) : entry));
            setViewport(null);
          }}>{entries.map(entry => <option key={entry.version} value={entry.version} disabled={selected[1 - index] === entry.version}>{entryLabel(entry.version)}</option>)}</select>
        )}</div>}
        {contents.length > 0 && (mode !== 'compare' || contents.length === 2) ? <>
          {mode === 'list' && <div className="document-versions-description"><strong>{entryLabel(contents[0]!.version)}</strong><span>只读</span>
            {/* 工作副本的描述就是「当前工作副本」，跟标题重复，不重复显示。 */}
            {contents[0]!.version !== WORKING_COPY_VERSION && contents[0]!.description && <p>{contents[0]!.description}</p>}
            {!drawing && <button type="button" onClick={() => setSource(value => !value)}>{source ? '查看内容' : '查看源码'}</button>}
            {/* 工作副本就是当前状态，没有「恢复到它」这回事。 */}
            {!drawing && contents[0]!.available && contents[0]!.version !== WORKING_COPY_VERSION && <button type="button" disabled={busy}
              onClick={() => void restore(contents[0]!.version, contents[0]!.content)}>恢复此版本</button>}
          </div>}
          {contents.some(item => !item.available) && <p className="document-versions-unavailable">部分版本的内容保存在 Git 历史里，当前取不到（git 不可用或没有对应提交）。</p>}
          {drawing ? <div className="document-versions-drawings">{contents.map((version, index) =>
            <VersionDrawingPreview key={version.version} content={version.content} sourceId={String(index)}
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
