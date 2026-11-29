import { useState } from 'react';
import type { MindMapCanvasNode } from 'simple-mind-map';
import {
  mindMapLineShapes, mindMapNodeStyleFields, mindMapShapes, mindMapThemeConfig, mindMapThemes,
  type MindMapAppearance, type MindMapNodeStyle, type MindMapStyleScope,
} from './mind-map-node.js';
import { MindMapColorPicker, MindMapLayoutPicker, MindMapStrokeControls } from './MindMapStylePickers.js';

interface Props {
  appearance: MindMapAppearance;
  activeNode: MindMapCanvasNode | null;
  onAppearanceChange: (setting: Partial<MindMapAppearance>) => void;
  onNodeStyleChange: (uid: string, scope: MindMapStyleScope, style: MindMapNodeStyle | null) => void;
  id: string;
}

const colors = [
  ['fillColor', '填充', '#ffffff'],
  ['borderColor', '边框', '#549688'],
  ['color', '文字', '#565656'],
] as const;

const quickStyles: { name: string; style: Required<MindMapNodeStyle> }[] = [
  { name: '海蓝', style: { shape: 'roundedRectangle', fillColor: '#eaf3ff', borderColor: '#1d57a0', borderWidth: 1, color: '#173d71', fontSize: 16, fontWeight: 'bold' } },
  { name: '薄荷', style: { shape: 'roundedRectangle', fillColor: '#e5f5eb', borderColor: '#367c61', borderWidth: 1, color: '#235b46', fontSize: 15, fontWeight: 'normal' } },
  { name: '薰衣草', style: { shape: 'ellipse', fillColor: '#f1e9ff', borderColor: '#7950b6', borderWidth: 1, color: '#533285', fontSize: 15, fontWeight: 'normal' } },
  { name: '暖橙强调', style: { shape: 'roundedRectangle', fillColor: '#fff0d9', borderColor: '#ad570f', borderWidth: 2, color: '#783509', fontSize: 16, fontWeight: 'bold' } },
  { name: '深色标题', style: { shape: 'rectangle', fillColor: '#344054', borderColor: '#344054', borderWidth: 0, color: '#ffffff', fontSize: 18, fontWeight: 'bold' } },
  { name: '灰色细框', style: { shape: 'rectangle', fillColor: '#ffffff', borderColor: '#8993a2', borderWidth: 1, color: '#344054', fontSize: 14, fontWeight: 'normal' } },
];

export function MindMapStylePanel({ appearance, activeNode, onAppearanceChange, onNodeStyleChange, id }: Props) {
  const [scope, setScope] = useState<MindMapStyleScope>('node');
  const uid = activeNode?.getData().uid;
  const hasDescendants = Boolean(activeNode?.nodeData.children.length);
  const hasSiblings = Boolean(activeNode?.parent && activeNode.parent.nodeData.children.length > 1);
  const effectiveScope = (scope === 'descendants' && !hasDescendants) || (scope === 'siblings' && !hasSiblings)
    ? 'node' : scope;
  const { branchLine, layout } = appearance;
  const canAdjustShape = ['logicalStructure', 'logicalStructureLeft', 'mindMap', 'verticalTimeline'].includes(layout);
  const themeLineColor = String(mindMapThemeConfig({ ...appearance, branchLine: undefined }).lineColor ?? '#549688');
  return <aside className="mind-map-style" id={id} aria-label="思维导图样式">
    <fieldset>
      <legend>整图样式</legend>
      <label className="mind-map-style__row">
        <span>主题</span>
        <select aria-label="主题" value={appearance.palette ? 'imported' : appearance.theme} onChange={event => onAppearanceChange({
          theme: event.currentTarget.value as MindMapAppearance['theme'],
          palette: undefined,
        })}>
          {appearance.palette && <option value="imported" disabled>导入配色</option>}
          {Object.entries(mindMapThemes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <MindMapLayoutPicker value={appearance.layout} onChange={layout => onAppearanceChange({ layout })} />
      <label className="mind-map-style__row">
        <span>分支配色</span>
        <select aria-label="分支颜色" value={appearance.branchColors ? 'multicolor' : 'theme'}
          onChange={event => onAppearanceChange({ branchColors: event.currentTarget.value === 'multicolor' })}>
          <option value="theme">统一配色</option>
          <option value="multicolor">多色分支</option>
        </select>
      </label>
      <details className="mind-map-style__subsection">
        <summary>分支线样式</summary>
        {canAdjustShape && <label className="mind-map-style__row">
          <span>走线</span>
          <select aria-label="走线" value={branchLine?.shape ?? 'straight'}
            onChange={event => onAppearanceChange({
              branchLine: { ...branchLine, shape: event.currentTarget.value as keyof typeof mindMapLineShapes },
            })}>
            {Object.entries(mindMapLineShapes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>}
        <MindMapStrokeControls value={branchLine ?? {}} defaults={{ width: 1, dash: 'solid', color: themeLineColor }}
          showColor={!appearance.branchColors} onChange={patch => onAppearanceChange({ branchLine: { ...branchLine, ...patch } })} />
      </details>
    </fieldset>
    <fieldset>
      <legend>节点样式</legend>
      {activeNode && uid ? <>
        <label className="mind-map-style__row">
          <span>应用到</span>
          <select aria-label="应用到" value={effectiveScope}
            onChange={event => setScope(event.currentTarget.value as MindMapStyleScope)}>
            <option value="node">当前节点</option>
            <option value="siblings" disabled={!hasSiblings}>当前及同级</option>
            <option value="descendants" disabled={!hasDescendants}>所有后代节点</option>
          </select>
        </label>
        <NodeStyleControls key={`${uid}/${effectiveScope}`} node={activeNode} bulk={effectiveScope !== 'node'}
          onApply={style => onNodeStyleChange(uid, effectiveScope, style)} />
      </> : <p>选择节点后可调整样式</p>}
    </fieldset>
  </aside>;
}

function NodeStyleControls({ node, bulk, onApply }: {
  node: MindMapCanvasNode;
  bulk: boolean;
  onApply: (style: MindMapNodeStyle | null) => void;
}) {
  const [draft, setDraft] = useState<MindMapNodeStyle>({});
  const change = (style: MindMapNodeStyle) => {
    if (bulk) setDraft(previous => ({ ...previous, ...style }));
    else onApply(style);
  };
  const value = (field: keyof MindMapNodeStyle) => bulk ? draft[field] ?? '' : String(node.style.getStyle(field));
  const unchanged = bulk && <option value="" disabled>选择样式</option>;
  return <>
    <div className="mind-map-style__quick" role="group" aria-label="快速样式">
      <span>快速样式</span>
      <div className="mind-map-style__presets">
        {quickStyles.map(({ name, style }) => <button type="button" key={name}
          className="md-editor__tb-btn mind-map-style__preset" title={name} aria-label={name}
          aria-pressed={bulk ? undefined : mindMapNodeStyleFields.every(field => node.style.getStyle(field) === style[field])}
          onClick={() => { setDraft({}); onApply(style); }}>
          <span aria-hidden="true" className={`mind-map-style__sample is-${style.shape}`}
            style={{ backgroundColor: style.fillColor, color: style.color, borderColor: style.borderColor,
              borderWidth: style.borderWidth, fontWeight: style.fontWeight }}>文</span>
        </button>)}
      </div>
    </div>
    <label className="mind-map-style__row">
      <span>形状</span>
      <select aria-label="形状" value={value('shape')}
        onChange={event => change({ shape: event.currentTarget.value as MindMapNodeStyle['shape'] })}>
        {unchanged}
        {Object.entries(mindMapShapes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
    {colors.map(([key, label, fallback]) => <MindMapColorPicker key={key} label={label} fallback={fallback}
      value={bulk ? draft[key] : node.style.getStyle(key)} onChange={color => change({ [key]: color })} />)}
    <label className="mind-map-style__row">
      <span>边框宽度</span>
      <select aria-label="边框宽度" value={value('borderWidth')}
        onChange={event => change({ borderWidth: Number(event.currentTarget.value) })}>
        {unchanged}
        {Array.from({ length: 7 }, (_, value) => <option key={value} value={value}>{value} px</option>)}
      </select>
    </label>
    <label className="mind-map-style__row">
      <span>字号</span>
      <select aria-label="字号" value={value('fontSize')}
        onChange={event => change({ fontSize: Number(event.currentTarget.value) })}>
        {unchanged}
        {Array.from({ length: 39 }, (_, index) => index + 10)
          .map(size => <option key={size} value={size}>{size} px</option>)}
      </select>
    </label>
    <label className="mind-map-style__row">
      <span>字重</span>
      <select aria-label="字重" value={value('fontWeight')}
        onChange={event => change({ fontWeight: event.currentTarget.value as MindMapNodeStyle['fontWeight'] })}>
        {unchanged}
        <option value="normal">常规</option>
        <option value="bold">加粗</option>
      </select>
    </label>
    <div className="mind-map-style__actions">
      {bulk && <button type="button" className="md-editor__tb-btn is-active"
        disabled={!Object.keys(draft).length} onClick={() => onApply(draft)}>应用样式</button>}
      <button type="button" className="md-editor__tb-btn"
        onClick={() => { setDraft({}); onApply(null); }}>恢复主题样式</button>
    </div>
  </>;
}
