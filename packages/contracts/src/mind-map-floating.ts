export interface MindMapFloatingPosition {
  floating?: true;
  customLeft?: number;
  customTop?: number;
}

export function floatingMindMapPosition(x: unknown, y: unknown): MindMapFloatingPosition {
  const coordinate = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1_000_000 ? value : undefined;
  const left = coordinate(x);
  const top = coordinate(y);
  return left === undefined || top === undefined
    ? { floating: true }
    : { floating: true, customLeft: left, customTop: top };
}
