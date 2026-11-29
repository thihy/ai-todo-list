import type { DrawingScene } from './documents.js';
import type { DrawingMeta } from './tasks.js';

export const DRAWING_EXTENSION_SERVICE_ID = 'document-editor.drawing';

/**
 * Stable integration contract exposed by the drawing editor package while its
 * payload is installed. The host and external SDK consume this interface
 * without importing the Excalidraw implementation.
 */
export interface DrawingExtensionService {
  list(todoId: string): DrawingMeta[];
  get(id: string): DrawingMeta | null;
  read(id: string): DrawingScene;
  save(
    todoId: string,
    scene: DrawingScene,
    id?: string,
    title?: string,
  ): DrawingMeta;
  delete(id: string): void;
}
