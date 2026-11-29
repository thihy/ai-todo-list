export const xmindStructures = {
  logicalStructure: 'org.xmind.ui.logic.right',
  logicalStructureLeft: 'org.xmind.ui.logic.left',
  mindMap: 'org.xmind.ui.map',
  organizationStructure: 'org.xmind.ui.org-chart.down',
  catalogOrganization: 'org.xmind.ui.tree.right',
  timeline: 'org.xmind.ui.timeline.horizontal',
  verticalTimeline: 'org.xmind.ui.timeline.vertical',
  fishbone: 'org.xmind.ui.fishbone.leftHeaded',
} as const;

type Layout = keyof typeof xmindStructures;

export function readXMindLayout(value: unknown): Layout | undefined {
  if (value === 'org.xmind.ui.map.unbalanced') return 'mindMap';
  return (Object.keys(xmindStructures) as Layout[]).find(layout => xmindStructures[layout] === value);
}

const shapes = {
  rectangle: 'org.xmind.topicShape.rect',
  roundedRectangle: 'org.xmind.topicShape.roundedRect',
  ellipse: 'org.xmind.topicShape.ellipse',
  diamond: 'org.xmind.topicShape.diamond',
  parallelogram: 'org.xmind.topicShape.parallelogram',
} as const;

type Shape = keyof typeof shapes;

export interface XMindNodeStyle {
  shape?: Shape;
  fillColor?: string;
  borderColor?: string;
  borderWidth?: number;
  color?: string;
  fontSize?: number;
  fontWeight?: 'normal' | 'bold';
}

function color(value: unknown) {
  return typeof value === 'string' && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(value) ? value : undefined;
}

function size(value: unknown, min: number, max: number) {
  const number = typeof value === 'number' ? value :
    (typeof value === 'string' && /^\d+(?:pt|px)?$/.test(value) ? Number.parseInt(value, 10) : NaN);
  return Number.isInteger(number) && number >= min && number <= max ? number : undefined;
}

export function readXMindNodeStyle(properties: Record<string, unknown>): XMindNodeStyle {
  const fill = properties['svg:fill'];
  const weight = properties['fo:font-weight'];
  const numericWeight = typeof weight === 'number' || typeof weight === 'string' ? Number(weight) : NaN;
  return {
    shape: (Object.keys(shapes) as Shape[]).find(shape => shapes[shape] === properties['shape-class']),
    fillColor: fill === 'none' ? 'transparent' : color(fill),
    borderColor: color(properties['border-line-color']),
    borderWidth: size(properties['border-line-width'], 0, 6),
    color: color(properties['fo:color']),
    fontSize: size(properties['fo:font-size'], 10, 48),
    fontWeight: weight === 'bold' || numericWeight >= 600 ? 'bold' :
      weight === 'normal' || numericWeight === 400 ? 'normal' : undefined,
  };
}

export function xmindNodeStyleProperties(style: XMindNodeStyle) {
  return {
    ...(style.shape ? { 'shape-class': shapes[style.shape] } : {}),
    ...(style.fillColor ? { 'svg:fill': style.fillColor === 'transparent' ? 'none' : style.fillColor } : {}),
    ...(style.borderColor ? { 'border-line-color': style.borderColor } : {}),
    ...(style.borderWidth !== undefined ? { 'border-line-width': String(style.borderWidth) } : {}),
    ...(style.color ? { 'fo:color': style.color } : {}),
    ...(style.fontSize !== undefined ? { 'fo:font-size': style.fontSize } : {}),
    ...(style.fontWeight ? { 'fo:font-weight': style.fontWeight } : {}),
  };
}

const lineShapes = {
  straight: 'org.xmind.branchConnection.elbow',
  curve: 'org.xmind.branchConnection.curve',
  direct: 'org.xmind.branchConnection.straight',
} as const;

const linePatterns = { solid: 'solid', dashed: 'dash', dotted: 'dot' } as const;

export interface XMindLineStyle {
  shape?: keyof typeof lineShapes;
  dash?: keyof typeof linePatterns;
  color?: string;
  width?: number;
}

export function readXMindLineStyle(properties: Record<string, unknown>): XMindLineStyle | undefined {
  const connection = properties['line-class'];
  const shape = connection === 'org.xmind.branchConnection.roundedElbow' ? 'straight' :
    (Object.keys(lineShapes) as Array<keyof typeof lineShapes>).find(key => lineShapes[key] === connection);
  const dash = (Object.keys(linePatterns) as Array<keyof typeof linePatterns>)
    .find(key => linePatterns[key] === properties['line-pattern']);
  const lineColor = color(properties['line-color']);
  const width = size(properties['line-width'], 1, 6);
  return shape || dash || lineColor || width ? { shape, dash, color: lineColor, width } : undefined;
}

export function xmindLineProperties(style: XMindLineStyle) {
  return {
    ...(style.shape ? { 'line-class': lineShapes[style.shape] } : {}),
    ...(style.dash ? { 'line-pattern': linePatterns[style.dash] } : {}),
    ...(style.color ? { 'line-color': style.color } : {}),
    ...(style.width ? { 'line-width': String(style.width) } : {}),
  };
}

export interface MindMapThemePalette {
  backgroundColor?: string;
  root?: XMindNodeStyle;
  second?: XMindNodeStyle;
  node?: XMindNodeStyle;
  branchColors?: string[];
}

export function readMindMapThemePalette(input: MindMapThemePalette | undefined): MindMapThemePalette | undefined {
  if (!input || typeof input !== 'object') return;
  const backgroundColor = color(input.backgroundColor);
  const branchColors = Array.isArray(input.branchColors)
    ? input.branchColors.filter(value => color(value) !== undefined).slice(0, 24) : [];
  const palette: MindMapThemePalette = {
    ...(backgroundColor ? { backgroundColor } : {}),
    ...(branchColors.length ? { branchColors } : {}),
  };
  for (const level of ['root', 'second', 'node'] as const) {
    const style = input[level];
    if (!style || typeof style !== 'object') continue;
    const properties = readXMindNodeStyle({
      'shape-class': typeof style.shape === 'string' && Object.hasOwn(shapes, style.shape) ? shapes[style.shape] : undefined,
      'svg:fill': style.fillColor === 'transparent' ? 'none' : style.fillColor,
      'border-line-color': style.borderColor, 'border-line-width': style.borderWidth,
      'fo:color': style.color, 'fo:font-size': style.fontSize, 'fo:font-weight': style.fontWeight,
    });
    for (const key of Object.keys(properties) as Array<keyof XMindNodeStyle>) {
      if (properties[key] === undefined) delete properties[key];
    }
    if (Object.keys(properties).length) palette[level] = properties;
  }
  return Object.keys(palette).length ? palette : undefined;
}
