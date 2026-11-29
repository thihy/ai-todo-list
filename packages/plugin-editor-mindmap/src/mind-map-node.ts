import type { MindMapNode } from 'simple-mind-map';
import { floatingMindMapPosition } from '@ai-todo/contracts';
import { readMindMapThemePalette, type MindMapThemePalette } from '@ai-todo/contracts';
import { readMindMapTopicDetails } from './mind-map-topics.js';
import { lineDashes, readMindMapElements, readMindMapLineStyle, validMindMapId, type MindMapLineStyle } from './mind-map-elements.js';

import { mindMapLayouts, mindMapThemes } from '@ai-todo/contracts';
export { mindMapLayouts, mindMapThemes };

export const mindMapShapes = {
  rectangle: '矩形',
  roundedRectangle: '圆角',
  ellipse: '椭圆',
  diamond: '菱形',
  parallelogram: '平行四边形',
} as const;

export interface MindMapAppearance {
  theme: keyof typeof mindMapThemes;
  layout: keyof typeof mindMapLayouts;
  branchColors: boolean;
  palette?: MindMapThemePalette;
  branchLine?: MindMapLineStyle & { shape?: keyof typeof mindMapLineShapes };
}

export const mindMapLineShapes = { straight: '折线', curve: '曲线', direct: '直线' } as const;

export interface MindMapNodeStyle {
  shape?: keyof typeof mindMapShapes;
  fillColor?: string;
  borderColor?: string;
  borderWidth?: number;
  color?: string;
  fontSize?: number;
  fontWeight?: 'normal' | 'bold';
}

export type MindMapStyleScope = 'node' | 'siblings' | 'descendants';

export const defaultMindMapAppearance: MindMapAppearance = {
  theme: 'classic', layout: 'logicalStructure', branchColors: false,
};

const themes = {
  ocean: { accent: '#1d57a0', tint: '#eaf3ff', surface: '#f6faff', text: '#244165' },
  dusk: { accent: '#6846a1', tint: '#f2eaff', surface: '#fcf8ff', text: '#483563' },
  ink: { accent: '#344054', tint: '#edf0f3', surface: '#f8f9fb', text: '#344054' },
};

export function mindMapThemeConfig({ theme, branchLine, palette }: MindMapAppearance): Record<string, unknown> {
  const line = {
    ...(branchLine?.color ? { lineColor: branchLine.color } : {}),
    ...(branchLine?.width ? { lineWidth: branchLine.width } : {}),
    ...(branchLine?.dash ? { lineDasharray: lineDashes[branchLine.dash] } : {}),
    ...(branchLine?.shape ? { lineStyle: branchLine.shape } : {}),
  };
  if (palette) {
    const { branchColors: _colors, ...colors } = palette;
    return { ...colors, ...line };
  }
  if (theme === 'classic') return {
    root: { borderColor: '#549688' },
    node: { borderColor: '#549688' },
    ...line,
  };
  const { accent, tint, surface, text } = themes[theme];
  return {
    backgroundColor: surface,
    lineColor: accent,
    root: { fillColor: accent, borderColor: accent },
    second: { fillColor: tint, borderColor: accent, color: text },
    node: { color: text, borderColor: accent },
    ...line,
  };
}

export const mindMapBranchPalette = ['#277364', '#915027', '#4e64af', '#a44c70', '#6650a2', '#7c5c15'];

export function mindMapRainbowLines(appearance: MindMapAppearance) {
  return { open: appearance.branchColors, colorsList: appearance.palette?.branchColors ?? mindMapBranchPalette };
}

export const mindMapNodeStyleFields = [
  'shape', 'fillColor', 'borderColor', 'borderWidth', 'color', 'fontSize', 'fontWeight',
] as const satisfies readonly (keyof MindMapNodeStyle)[];

function isOption<T extends object>(input: unknown, options: T): input is keyof T {
  return typeof input === 'string' && Object.hasOwn(options, input);
}

function validColor(input: unknown): input is string {
  return typeof input === 'string' && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(input);
}

function boundedInteger(input: unknown, min: number, max: number): input is number {
  return typeof input === 'number' && Number.isInteger(input) && input >= min && input <= max;
}

function localMindMapNodeStyle(style: MindMapNodeStyle): MindMapNodeStyle {
  const { shape, fillColor, borderColor, borderWidth, color, fontSize, fontWeight } = style;
  return {
    ...(isOption(shape, mindMapShapes) ? { shape } : {}),
    ...(validColor(fillColor) || fillColor === 'transparent' ? { fillColor } : {}),
    ...(validColor(borderColor) ? { borderColor } : {}),
    ...(boundedInteger(borderWidth, 0, 6) ? { borderWidth } : {}),
    ...(validColor(color) ? { color } : {}),
    ...(boundedInteger(fontSize, 10, 48) ? { fontSize } : {}),
    ...(fontWeight === 'normal' || fontWeight === 'bold' ? { fontWeight } : {}),
  };
}

// Files from disk can contain arbitrary engine properties, including remote
// image URLs. Pass only plain text, structure, and supported appearance fields.
export function localMindMapNode(input: unknown): MindMapNode {
  const node = input as Partial<MindMapNode> | null;
  if (typeof node?.data?.text !== 'string' || !Array.isArray(node.children)) {
    throw new Error('无法读取思维导图节点');
  }
  const { text, uid, expand } = node.data;
  return {
    data: {
      text,
      ...(validMindMapId(uid) ? { uid } : {}),
      // The renderer also writes its implicit expanded state during layout.
      ...(expand === false ? { expand } : {}),
      ...(node.data.floating === true ? floatingMindMapPosition(node.data.customLeft, node.data.customTop) : {}),
      ...localMindMapNodeStyle(node.data),
      ...readMindMapTopicDetails(node.data),
      ...readMindMapElements(node.data, node.children.length),
    },
    children: node.children.map(localMindMapNode),
  };
}

export function decodeMindMap(content: string) {
  const input = JSON.parse(content) as { appearance?: Partial<MindMapAppearance> } | null;
  const root = localMindMapNode(input);
  const appearance = input?.appearance;
  const palette = readMindMapThemePalette(appearance?.palette);
  const lineShape = appearance?.branchLine?.shape;
  const branchLine = {
    ...readMindMapLineStyle(appearance?.branchLine),
    ...(isOption(lineShape, mindMapLineShapes) ? { shape: lineShape } : {}),
  };
  return {
    root,
    appearance: {
      theme: isOption(appearance?.theme, mindMapThemes) ? appearance.theme : defaultMindMapAppearance.theme,
      layout: isOption(appearance?.layout, mindMapLayouts) ? appearance.layout : defaultMindMapAppearance.layout,
      branchColors: appearance?.branchColors === true,
      ...(palette ? { palette } : {}),
      ...(Object.keys(branchLine).length ? { branchLine } : {}),
    } satisfies MindMapAppearance,
  };
}

export function encodeMindMap(data: MindMapNode, appearance: MindMapAppearance): string {
  const { theme, layout, branchColors, branchLine, palette } = appearance;
  const root = localMindMapNode(data);
  if (theme === defaultMindMapAppearance.theme && layout === defaultMindMapAppearance.layout && !branchColors && !branchLine && !palette) {
    return JSON.stringify(root);
  }
  return JSON.stringify({ ...root, appearance: { theme, layout, branchColors, branchLine, palette } });
}

export function applyMindMapNodeStyle(
  root: MindMapNode,
  uid: string,
  scope: MindMapStyleScope,
  style: MindMapNodeStyle | null,
  activeUids: ReadonlySet<string | undefined>,
): boolean {
  const targets: MindMapNode[] = [];
  function collectDescendants(node: MindMapNode) {
    targets.push(...node.children);
    node.children.forEach(collectDescendants);
  }
  function restoreActiveState(node: MindMapNode) {
    if (activeUids.has(node.data.uid)) node.data.isActive = true;
    node.children.forEach(restoreActiveState);
  }
  function findSelected(node: MindMapNode, parent?: MindMapNode): boolean {
    if (node.data.uid !== uid) return node.children.some(child => findSelected(child, node));
    if (scope === 'descendants') collectDescendants(node);
    else targets.push(...(scope === 'siblings' && parent ? parent.children : [node]));
    return true;
  }
  findSelected(root);
  let changed = false;
  for (const node of targets) {
    for (const field of mindMapNodeStyleFields) {
      if (style && !Object.hasOwn(style, field)) continue;
      const value = style?.[field];
      if (node.data[field] === value) continue;
      if (value === undefined) delete node.data[field];
      else Object.assign(node.data, { [field]: value });
      changed = true;
    }
  }
  if (changed) restoreActiveState(root);
  return changed;
}
