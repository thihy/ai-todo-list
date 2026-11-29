import type { Display, Point, Rectangle, Screen } from 'electron';

export function getAllDisplays(screen: Pick<Screen, 'getAllDisplays'>): Display[] {
  return screen.getAllDisplays();
}

export function getDisplayAtPoint(
  screen: Pick<Screen, 'getDisplayNearestPoint'>,
  point: Point,
): Display {
  return screen.getDisplayNearestPoint(point);
}

export function getDisplayAtCursor(
  screen: Pick<Screen, 'getCursorScreenPoint' | 'getDisplayNearestPoint'>,
): Display {
  return getDisplayAtPoint(screen, screen.getCursorScreenPoint());
}

export function getWorkAreaAtCursor(
  screen: Pick<Screen, 'getCursorScreenPoint' | 'getDisplayNearestPoint'>,
): Rectangle {
  return getDisplayAtCursor(screen).workArea;
}
