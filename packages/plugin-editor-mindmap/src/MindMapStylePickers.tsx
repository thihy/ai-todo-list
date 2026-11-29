import { useRef, useState } from 'react';
import { mindMapLayouts, type MindMapAppearance } from './mind-map-node.js';
import type { MindMapLineStyle } from './mind-map-elements.js';

type Layout = MindMapAppearance['layout'];
const diagrams: Record<Layout, { path: string; nodes: [number, number][] }> = {
  logicalStructure: { path: 'M7 16H22V6H37M22 16H37M22 16V26H37', nodes: [[7, 16], [37, 6], [37, 16], [37, 26]] },
  logicalStructureLeft: { path: 'M37 16H22V6H7M22 16H7M22 16V26H7', nodes: [[37, 16], [7, 6], [7, 16], [7, 26]] },
  mindMap: { path: 'M7 8H13Q17 8 22 16Q27 24 31 24H37M7 24H13Q17 24 22 16Q27 8 31 8H37', nodes: [[22, 16], [7, 8], [7, 24], [37, 8], [37, 24]] },
  organizationStructure: { path: 'M22 7V17H8V25M22 17V25M22 17H36V25', nodes: [[22, 7], [8, 25], [22, 25], [36, 25]] },
  catalogOrganization: { path: 'M9 6V25H35M9 15H23M9 25H20V22H27', nodes: [[9, 6], [23, 15], [27, 22], [35, 25]] },
  timeline: { path: 'M6 16H39M19 16V26M33 16V6', nodes: [[6, 16], [19, 16], [33, 16], [19, 26], [33, 6]] },
  verticalTimeline: { path: 'M21 5V28M21 13H34M21 22H8', nodes: [[21, 5], [21, 13], [21, 22], [34, 13], [8, 22]] },
  fishbone: { path: 'M6 16H38M18 16L11 6M29 16L22 26M34 16L27 6', nodes: [[6, 16], [11, 6], [22, 26], [27, 6]] },
};

function LayoutDiagram({ layout }: { layout: Layout }) {
  const { path, nodes } = diagrams[layout];
  return <svg viewBox="0 0 44 32" aria-hidden="true">
    <path d={path} fill="none" stroke="currentColor" strokeWidth="1.25" />
    {nodes.map(([x, y], index) => <rect key={index} x={x - 3.5} y={y - 2.5} width="7" height="5" rx="1"
      fill={index === 0 ? 'currentColor' : 'var(--bg-surface)'} stroke="currentColor" strokeWidth="1.25" />)}
  </svg>;
}

export function MindMapLayoutPicker({ value, onChange }: { value: Layout; onChange: (layout: Layout) => void }) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);
  return <details className="mind-map-layout-picker" ref={disclosure}>
    <summary ref={trigger} aria-label={`布局 · ${mindMapLayouts[value]}`}>
      <LayoutDiagram layout={value} /><span>{mindMapLayouts[value]}</span><span aria-hidden="true">⌄</span>
    </summary>
    <div className="mind-map-layout-picker__grid" role="group" aria-label="导图布局">
      {(Object.keys(mindMapLayouts) as Layout[]).map(layout => <button key={layout} type="button"
        aria-pressed={layout === value} onClick={() => {
          onChange(layout);
          if (disclosure.current) disclosure.current.open = false;
          trigger.current?.focus();
        }}>
        <LayoutDiagram layout={layout} /><span>{mindMapLayouts[layout]}</span>
      </button>)}
    </div>
  </details>;
}

const topColors = ['#1e1e1e', '#ffffff', '#e03131', '#2f9e44', '#1971c2', '#f08c00'];
const colorRows = [
  '#f1f3f5', '#adb5bd', '#495057', '#7038a4', '#9c36b5', '#a61e4d',
  '#ffc9c9', '#ffe8cc', '#fff3bf', '#d3f9d8', '#c5f6fa', '#d0ebff',
  '#f06595', '#ff8787', '#ff922b', '#fcc419', '#69db7c', '#38d9a9',
  '#3bc9db', '#74c0fc', '#748ffc', '#b197fc', '#e599f7', '#ffd8a8',
];

function hexColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(value)) return '#' + [...value.toLowerCase().slice(1)].map(char => char.repeat(2)).join('');
  return undefined;
}

export function MindMapColorPicker({ label, value, fallback, onChange }: {
  label: string; value: unknown; fallback: string; onChange: (color: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const current = hexColor(value);
  const swatches = (colors: string[]) => colors.map(color => <button key={color} type="button"
    className="mind-map-color-picker__swatch" style={{ backgroundColor: color }} title={color}
    aria-label={`${label} ${color}`} aria-pressed={current === color} onClick={() => onChange(color)} />);
  return <div className="mind-map-color-picker" role="group" aria-label={label}>
    <div className="mind-map-color-picker__row">
      <span>{label}</span>
      {swatches(topColors)}
      <button className="mind-map-color-picker__more" type="button" aria-expanded={expanded}
        aria-label={`更多${label}颜色`} onClick={() => setExpanded(open => !open)}>…</button>
    </div>
    {expanded && <div className="mind-map-color-picker__extra">
      <div className="mind-map-color-picker__grid">{swatches(colorRows)}</div>
      <label className="mind-map-style__row">
        <span>自定义</span>
        <input type="color" aria-label={label} value={current ?? fallback}
          onChange={event => onChange(event.currentTarget.value)} />
      </label>
    </div>}
  </div>;
}

export function MindMapStrokeControls({ value, defaults, onChange, showColor = true }: {
  value: MindMapLineStyle;
  defaults: Required<MindMapLineStyle>;
  onChange: (patch: MindMapLineStyle) => void;
  showColor?: boolean;
}) {
  return <div className="mind-map-stroke">
    <div className="mind-map-stroke__selects">
      <label>线宽
        <select aria-label="线宽" value={value.width ?? defaults.width}
          onChange={event => onChange({ width: Number(event.currentTarget.value) })}>
          {[1, 2, 3, 4, 5, 6].map(width => <option key={width} value={width}>{width} px</option>)}
        </select>
      </label>
      <label>描边
        <select aria-label="描边" value={value.dash ?? defaults.dash}
          onChange={event => onChange({ dash: event.currentTarget.value as MindMapLineStyle['dash'] })}>
          <option value="solid">实线</option><option value="dashed">虚线</option><option value="dotted">点线</option>
        </select>
      </label>
    </div>
    {showColor && <MindMapColorPicker label="线色" value={value.color ?? defaults.color}
      fallback={defaults.color} onChange={color => onChange({ color })} />}
  </div>;
}
