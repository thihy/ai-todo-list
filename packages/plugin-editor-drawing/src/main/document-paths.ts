import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { slugify } from '@ai-todo/documents';

export const DEFAULT_DRAWING_TITLE = '绘图';

export function drawingFile(taskDir: string, drawingTitle: string): string {
  return join(taskDir, drawingFileName(drawingTitle));
}

export function drawingFileName(
  drawingTitle: string | null | undefined,
): string {
  const label = (drawingTitle ?? '').trim();
  return `${slugify(label || DEFAULT_DRAWING_TITLE)}.excalidraw`;
}

export function drawingThumbFile(taskDir: string, drawingId: string): string {
  return join(taskDir, 'thumbs', `${drawingPreviewName(drawingId)}.thumb.png`);
}

export function drawingPreviewName(drawingId: string): string {
  return createHash('sha256').update(drawingId).digest('hex');
}
