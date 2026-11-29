import { useMemo, useState } from 'react';
import type { MindMapNode } from 'simple-mind-map';
import { mindMapTopicLink, mindMapTopicLinkId } from '@ai-todo/contracts';
import { normalizeWebLink } from '@ai-todo/contracts';
import { IconClose } from '@ai-todo/app-ui';
import { mindMapNumberingStyles, readMindMapNumbering } from '@ai-todo/contracts';
import {
  indexMindMapTopics, mindMapTopicNoteLength, mindMapTopicTagLength, mindMapTopicTagLimit,
  normalizeMindMapTags, readMindMapTopicDetails, topicMarkers, topicPriorityMarkers, topicProgressMarkers,
  type MindMapTopicDetails,
} from './mind-map-topics.js';

export function MindMapTopicDetailsForm({ title, details, targets, onApply, onClose }: {
  title: string; details: MindMapTopicDetails; targets: ReturnType<typeof indexMindMapTopics>;
  onApply: (details: MindMapTopicDetails) => void; onClose: () => void;
}) {
  const [note, setNote] = useState(details.note ?? '');
  const [numbering, setNumbering] = useState(details.numbering);
  const [tagText, setTagText] = useState(details.tag?.join('，') ?? '');
  const [priority, setPriority] = useState(details.icon?.find(value => Object.hasOwn(topicPriorityMarkers, value)) ?? '');
  const [progress, setProgress] = useState(details.icon?.find(value => Object.hasOwn(topicProgressMarkers, value)) ?? '');
  const initialTarget = mindMapTopicLinkId(details.hyperlink);
  const [linkKind, setLinkKind] = useState(initialTarget ? 'topic' : details.hyperlink ? 'web' : '');
  const [url, setUrl] = useState(initialTarget ? '' : details.hyperlink ?? '');
  const [target, setTarget] = useState(initialTarget ?? '');
  const missingTarget = target && !targets.some(item => item.uid === target);
  const [error, setError] = useState('');
  return <form className="mind-map-element-form mind-map-topic-details" aria-label="主题详情"
    onSubmit={event => {
      event.preventDefault();
      const values = tagText.split(/[,，\n]/);
      const tag = normalizeMindMapTags(values);
      if (tag.length > mindMapTopicTagLimit || values.some(value => value.trim().length > mindMapTopicTagLength)) {
        setError(`最多 ${mindMapTopicTagLimit} 个标签，每个不超过 ${mindMapTopicTagLength} 字。`);
        return;
      }
      const hyperlink = linkKind === 'topic' ? (target ? mindMapTopicLink(target) : '') : linkKind === 'web' ? url.trim() : '';
      if ((linkKind === 'topic' && !mindMapTopicLinkId(hyperlink)) || (linkKind === 'web' && !normalizeWebLink(hyperlink))) {
        setError(linkKind === 'topic' ? '请选择目标主题。' : '请输入有效的 HTTP 或 HTTPS 网页地址。');
        return;
      }
      onApply(readMindMapTopicDetails({
        note, tag, icon: [priority, progress], hyperlink, numbering,
        numberingOptions: numbering === details.numbering ? details.numberingOptions : undefined,
      }));
    }}>
    <header className="mind-map-topic-panel__header">
      <strong title={title}>{title}</strong>
      <button type="button" className="md-editor__tb-btn" title="关闭主题详情" aria-label="关闭主题详情"
        onClick={onClose}><IconClose size={14} /></button>
    </header>
    <label>备注<textarea autoFocus value={note} rows={4} maxLength={mindMapTopicNoteLength}
      onChange={event => setNote(event.currentTarget.value)} /></label>
    <label>标签<input value={tagText} placeholder="用逗号分隔" onChange={event => {
      setTagText(event.currentTarget.value);
      setError('');
    }} /></label>
    <div className="mind-map-topic-details__markers">
      <label>优先级标记
        <select value={priority} onChange={event => setPriority(event.currentTarget.value)}>
          <option value="">无</option>
          {Object.entries(topicPriorityMarkers).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label>进度标记
        <select value={progress} onChange={event => setProgress(event.currentTarget.value)}>
          <option value="">无</option>
          {Object.entries(topicProgressMarkers).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
    </div>
    <label>子主题编号
      <select value={numbering ?? ''} onChange={event => setNumbering(readMindMapNumbering(event.currentTarget.value))}>
        <option value="">默认</option>
        {Object.entries(mindMapNumberingStyles).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
    <label>链接到
      <select aria-label="链接到" value={linkKind} onChange={event => { setLinkKind(event.currentTarget.value); setError(''); }}>
        <option value="">无</option>
        <option value="web">网页</option>
        <option value="topic">本导图主题</option>
      </select>
    </label>
    {linkKind === 'web' && <label>网页地址
      <input value={url} placeholder="https://" onChange={event => { setUrl(event.currentTarget.value); setError(''); }} />
    </label>}
    {linkKind === 'topic' && <label>目标主题
      <select aria-label="目标主题" value={target} onChange={event => { setTarget(event.currentTarget.value); setError(''); }}>
        <option value="">请选择主题</option>
        {missingTarget && <option value={target} disabled>目标已删除</option>}
        {targets.map(item => <option key={item.uid} value={item.uid}>{item.path ? `${item.path} › ${item.text}` : item.text}</option>)}
      </select>
    </label>}
    {error && <span role="alert">{error}</span>}
    <button type="submit" className="md-editor__tb-btn mind-map-topic-details__apply">保存主题详情</button>
  </form>;
}

export function MindMapFindPanel({ tree, onSelect, onClose }: {
  tree: MindMapNode; onSelect: (uid: string) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState('');
  const [marker, setMarker] = useState('');
  const topics = useMemo(() => indexMindMapTopics(tree), [tree]);
  const tags = [...new Set(topics.flatMap(topic => topic.tag ?? []).concat(tag).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const markers = [...new Set(topics.flatMap(topic => topic.icon ?? []).concat(marker).filter(Boolean))].sort();
  const normalized = query.trim().toLocaleLowerCase();
  const filtering = Boolean(normalized || tag || marker);
  const results = filtering ? topics.filter(topic =>
    (!tag || topic.tag?.includes(tag)) && (!marker || topic.icon?.includes(marker)) &&
    [topic.text, topic.note, ...(topic.tag ?? [])]
      .some(text => text?.toLocaleLowerCase().includes(normalized))) : [];
  return <section className="mind-map-element-form mind-map-find" role="search" aria-label="导图内查找">
    <header className="mind-map-topic-panel__header">
      <input autoFocus type="search" aria-label="查找主题" placeholder="查找主题、备注或标签" value={query}
        onChange={event => setQuery(event.currentTarget.value)} onKeyDown={event => {
          if (event.key === 'Enter' && results[0]) {
            event.preventDefault();
            onSelect(results[0].uid);
          }
        }} />
      <button type="button" className="md-editor__tb-btn" title="关闭查找" aria-label="关闭查找"
        onClick={onClose}><IconClose size={14} /></button>
    </header>
    {tags.length > 0 && <select aria-label="按标签筛选" value={tag} onChange={event => setTag(event.currentTarget.value)}>
      <option value="">所有标签</option>
      {tags.map(value => <option key={value} value={value}>{value}</option>)}
    </select>}
    {markers.length > 0 && <select aria-label="按标记筛选" value={marker} onChange={event => setMarker(event.currentTarget.value)}>
      <option value="">所有标记</option>
      {markers.map(value => <option key={value} value={value}>{topicMarkers[value]}</option>)}
    </select>}
    {filtering && <span role="status">{results.length ? `${results.length} 个匹配主题` : '没有匹配主题'}</span>}
    {results.length > 0 && <ul className="mind-map-find__results">
      {results.map(topic => <li key={topic.uid}><button type="button" onClick={() => onSelect(topic.uid)}>
        <span>{topic.text}</span>{topic.path && <small title={topic.path}>{topic.path}</small>}
      </button></li>)}
    </ul>}
  </section>;
}
