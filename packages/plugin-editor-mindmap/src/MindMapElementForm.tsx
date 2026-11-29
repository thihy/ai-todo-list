import { useState } from 'react';
import { IconTrash } from '@ai-todo/app-ui';
import { MindMapStrokeControls } from './MindMapStylePickers.js';
import type { MindMapLineStyle } from './mind-map-elements.js';

export interface MindMapElementSelection {
  kind: '关系线' | '边界';
  text: string;
  lineStyle?: MindMapLineStyle;
  isPresent: () => boolean;
  update: (text: string, style?: MindMapLineStyle) => void;
  remove: () => void;
}

export function MindMapElementForm({ selection }: { selection: MindMapElementSelection }) {
  const [text, setText] = useState(selection.text);
  const [stroke, setStroke] = useState(selection.lineStyle);
  const label = selection.kind + '说明';
  const changed = text !== selection.text || stroke !== selection.lineStyle;
  return <form className="mind-map-element-form" onSubmit={event => {
    event.preventDefault();
    if (changed) selection.update(text, stroke);
  }}>
    <div className="mind-map-element-form__main">
      <label>{label}<input aria-label={label} value={text} onChange={event => setText(event.currentTarget.value)} /></label>
      <button type="submit" className="md-editor__tb-btn" disabled={!changed}>应用</button>
      <button type="button" className="md-editor__tb-btn" title={`删除${selection.kind}`} aria-label={`删除${selection.kind}`}
        onClick={selection.remove}><IconTrash size={14} /></button>
    </div>
    {stroke && <details className="mind-map-style__subsection">
      <summary>关系线样式</summary>
      <MindMapStrokeControls value={stroke} defaults={{ width: 2, dash: 'dashed', color: '#333333' }}
        onChange={patch => setStroke(previous => ({ ...previous, ...patch }))} />
    </details>}
  </form>;
}
