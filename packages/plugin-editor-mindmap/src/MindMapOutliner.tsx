import { useState } from 'react';
import type { MindMapNode } from 'simple-mind-map';
import { IconMinus, IconPlus } from '@ai-todo/app-ui';
import { mindMapNumberLabels } from './numbering.js';

export type MindMapOutlineAction = 'child' | 'sibling' | 'up' | 'down' | 'indent' | 'outdent' | 'remove';

interface Row {
  uid: string;
  text: string;
  numbering?: string;
  depth: number;
  hasChildren: boolean;
  hasPrevious: boolean;
  hasNext: boolean;
}

function outlineRows(root: MindMapNode, collapsed: ReadonlySet<string>): Row[] {
  const rows: Row[] = [];
  const labels = mindMapNumberLabels(root);
  function visit(node: MindMapNode, depth: number, index: number, total: number) {
    const { uid, text } = node.data;
    if (uid) rows.push({
      uid, text, numbering: labels.get(node), depth, hasChildren: node.children.length > 0,
      hasPrevious: index > 0, hasNext: index < total - 1,
    });
    if (!uid || !collapsed.has(uid)) node.children.forEach((child, childIndex) => visit(child, depth + 1, childIndex, node.children.length));
  }
  visit(root, 0, 0, 1);
  return rows;
}

const actions = [
  { key: 'child', label: '添加子主题', enabled: () => true },
  { key: 'sibling', label: '添加同级主题', enabled: (row: Row) => row.depth > 0 },
  { key: 'up', label: '上移', enabled: (row: Row) => row.hasPrevious },
  { key: 'down', label: '下移', enabled: (row: Row) => row.hasNext },
  { key: 'indent', label: '降级', enabled: (row: Row) => row.hasPrevious },
  { key: 'outdent', label: '升级', enabled: (row: Row) => row.depth > 1 },
  { key: 'remove', label: '删除主题及子主题', enabled: (row: Row) => row.depth > 0 },
] as const;

export function MindMapOutliner({ tree, initialUid, onAction, onRename, onLocate }: {
  tree: MindMapNode;
  initialUid?: string;
  onAction: (uid: string, action: MindMapOutlineAction) => string | undefined;
  onRename: (uid: string, text: string) => void;
  onLocate: (uid: string) => void;
}) {
  const [selectedUid, setSelectedUid] = useState(initialUid);
  const [editing, setEditing] = useState<{ uid: string; text: string }>();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const rows = outlineRows(tree, collapsed);
  const selected = rows.find(row => row.uid === selectedUid) ?? rows[0];

  function toggle(uid: string) {
    setCollapsed(current => {
      const next = new Set(current);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  }

  function execute(row: Row, action: MindMapOutlineAction) {
    const inserted = onAction(row.uid, action);
    if (!inserted) return;
    if (action === 'child' && collapsed.has(row.uid)) toggle(row.uid);
    setSelectedUid(inserted);
    setEditing({ uid: inserted, text: '' });
  }

  function commit() {
    if (!editing) return;
    if (editing.text.trim()) onRename(editing.uid, editing.text);
    setEditing(undefined);
  }

  return <section className="mind-map-outline" aria-label="思维导图大纲">
    <div className="mind-map-outline__tools" role="toolbar" aria-label="大纲编辑">
      <button type="button" className="md-editor__tb-btn" disabled={!selected}
        onClick={() => { if (selected) setEditing({ uid: selected.uid, text: selected.text }); }}>编辑标题</button>
      {actions.map(({ key, label, enabled }) => <button type="button" key={key} className="md-editor__tb-btn"
        disabled={!selected || !enabled(selected)} onClick={() => { if (selected) execute(selected, key); }}>{label}</button>)}
      <button type="button" className="md-editor__tb-btn" disabled={!selected}
        onClick={() => { if (selected) onLocate(selected.uid); }}>在画布中定位</button>
    </div>
    <ul className="mind-map-outline__rows">
      {rows.map(row => <li key={row.uid} className={row.uid === selected?.uid ? 'is-current' : ''}
        style={{ paddingInlineStart: `${Math.min(row.depth, 18) * 16 + 8}px` }}>
        {row.hasChildren ? <button type="button" className="md-editor__tb-btn" aria-expanded={!collapsed.has(row.uid)}
          aria-label={`${collapsed.has(row.uid) ? '展开' : '折叠'} ${row.text}`} onClick={() => toggle(row.uid)}>
          {collapsed.has(row.uid) ? <IconPlus size={12} /> : <IconMinus size={12} />}
        </button> : <span className="mind-map-outline__indent" aria-hidden="true">•</span>}
        {row.numbering && <span className="mind-map-outline__number">{row.numbering}</span>}
        {editing?.uid === row.uid ? <textarea autoFocus rows={Math.min(5, editing.text.split('\n').length)}
          className="mind-map-outline__name" aria-label="主题标题"
          placeholder={row.text} value={editing.text} onBlur={commit}
          onChange={event => setEditing({ uid: row.uid, text: event.currentTarget.value })}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); commit(); }
            if (event.key === 'Escape') { event.preventDefault(); setEditing(undefined); }
          }} /> : <button type="button" className="mind-map-outline__name"
          aria-current={row.uid === selected?.uid ? 'true' : undefined}
          onClick={() => setSelectedUid(row.uid)} onDoubleClick={() => setEditing({ uid: row.uid, text: row.text })}
          onKeyDown={event => {
            if (event.key === 'F2') {
              event.preventDefault();
              setSelectedUid(row.uid);
              setEditing({ uid: row.uid, text: row.text });
            }
          }}>
          {row.text || '未命名主题'}
        </button>}
      </li>)}
    </ul>
  </section>;
}
