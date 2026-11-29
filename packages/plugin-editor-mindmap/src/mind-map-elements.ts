import type { MindMapNode } from 'simple-mind-map';

type Point = { x: number; y: number };
const directions = ['left', 'right', 'top', 'bottom'] as const;
type Anchor = { dir: typeof directions[number]; range: number };
type Endpoints = { startPoint?: Anchor; endPoint?: Anchor };

export interface MindMapLineStyle { color?: string; width?: number; dash?: 'solid' | 'dashed' | 'dotted' }
interface EngineRelationshipStyle {
  associativeLineColor?: string;
  associativeLineWidth?: number;
  associativeLineDasharray?: 'none' | '6,4' | '2,3';
}
export const lineDashes = { solid: 'none', dashed: '6,4', dotted: '2,3' } as const;

export function readMindMapLineStyle(value: unknown): MindMapLineStyle {
  const { color, width, dash } = record(value);
  return {
    ...(typeof color === 'string' && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(color) ? { color } : {}),
    ...(typeof width === 'number' && Number.isInteger(width) && width >= 1 && width <= 6 ? { width } : {}),
    ...(dash === 'solid' || dash === 'dashed' || dash === 'dotted' ? { dash } : {}),
  };
}

export function readRelationshipStyle(style: unknown): MindMapLineStyle {
  const entry = record(style);
  return readMindMapLineStyle({
    color: entry.associativeLineColor,
    width: entry.associativeLineWidth,
    dash: (Object.keys(lineDashes) as (keyof typeof lineDashes)[]).find(key => lineDashes[key] === entry.associativeLineDasharray),
  });
}

export function toRelationshipStyle(style: MindMapLineStyle): EngineRelationshipStyle {
  return {
    ...(style.color ? { associativeLineColor: style.color } : {}),
    ...(style.width ? { associativeLineWidth: style.width } : {}),
    ...(style.dash ? { associativeLineDasharray: lineDashes[style.dash] } : {}),
  };
}

export interface MindMapNodeElements {
  associativeLineTargets?: string[];
  associativeLineText?: Record<string, string>;
  associativeLineStyle?: Record<string, EngineRelationshipStyle>;
  associativeLinePoint?: Endpoints[];
  associativeLineTargetControlOffsets?: [Point, Point][];
  outerFrame?: { groupId: string; text?: string };
  generalization?: { uid?: string; text: string; range: [number, number] | null }[];
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function validMindMapId(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{1,128}$/.test(value) && !Object.hasOwn(Object.prototype, value);
}

function coordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1_000_000;
}

function anchor(value: unknown): Anchor | undefined {
  const { dir, range } = record(value);
  const direction = directions.find(item => item === dir);
  return direction ? { dir: direction, range: coordinate(range) ? range : 0 } : undefined;
}

function points(value: unknown): [Point, Point] | undefined {
  if (!Array.isArray(value) || value.length !== 2) return;
  const first = record(value[0]);
  const second = record(value[1]);
  if (coordinate(first.x) && coordinate(first.y) && coordinate(second.x) && coordinate(second.y)) {
    return [{ x: first.x, y: first.y }, { x: second.x, y: second.y }];
  }
  return undefined;
}

function summary(value: unknown, childCount: number) {
  const { uid, text, range } = record(value);
  if (typeof text !== 'string') return;
  let span: [number, number] | null = null;
  if (range != null) {
    if (!Array.isArray(range) || range.length !== 2) return;
    const [start, end] = range;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end >= childCount) return;
    span = [start, end];
  }
  return { text, range: span, ...(validMindMapId(uid) ? { uid } : {}) };
}

export function readMindMapElements(data: MindMapNode['data'], childCount: number): MindMapNodeElements {
  const elements: MindMapNodeElements = {};
  const { groupId, text } = record(data.outerFrame);
  if (validMindMapId(groupId)) elements.outerFrame = { groupId, ...(typeof text === 'string' && text ? { text } : {}) };

  const summaries = (Array.isArray(data.generalization) ? data.generalization : [data.generalization])
    .flatMap(value => {
      const entry = summary(value, childCount);
      return entry ? [entry] : [];
    });
  if (summaries.length) elements.generalization = summaries;

  if (Array.isArray(data.associativeLineTargets)) {
    const targets: string[] = [];
    const labels = record(data.associativeLineText);
    const rawStyles = record(data.associativeLineStyle);
    const styles: Record<string, EngineRelationshipStyle> = {};
    const texts: Record<string, string> = {};
    const endpoints: Endpoints[] = [];
    const offsets: ([Point, Point] | undefined)[] = [];
    const rawEndpoints = Array.isArray(data.associativeLinePoint) ? data.associativeLinePoint : [];
    const rawOffsets = Array.isArray(data.associativeLineTargetControlOffsets) ? data.associativeLineTargetControlOffsets : [];
    data.associativeLineTargets.forEach((id, index) => {
      if (!validMindMapId(id) || id === data.uid || targets.includes(id)) return;
      targets.push(id);
      if (typeof labels[id] === 'string' && labels[id]) texts[id] = labels[id];
      const style = toRelationshipStyle(readRelationshipStyle(rawStyles[id]));
      if (Object.keys(style).length) styles[id] = style;
      const entry = record(rawEndpoints[index]);
      const startPoint = anchor(entry.startPoint);
      const endPoint = anchor(entry.endPoint);
      endpoints.push({ ...(startPoint ? { startPoint } : {}), ...(endPoint ? { endPoint } : {}) });
      offsets.push(points(rawOffsets[index]));
    });
    if (targets.length) elements.associativeLineTargets = targets;
    if (Object.keys(texts).length) elements.associativeLineText = texts;
    if (Object.keys(styles).length) elements.associativeLineStyle = styles;
    if (endpoints.some(value => value.startPoint || value.endPoint)) elements.associativeLinePoint = endpoints;
    if (offsets.length && offsets.every(value => value !== undefined)) elements.associativeLineTargetControlOffsets = offsets;
  }
  return elements;
}
