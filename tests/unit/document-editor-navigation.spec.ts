import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  allowDocumentEditorExit,
  registerDocumentEditorExitGuard,
} from '../../packages/app-ui/src/document-editor-navigation';

let cleanup: (() => void) | undefined;

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

describe('document editor navigation', () => {
  it('preserves retained editors when switching document tabs', async () => {
    const guard = vi.fn(async () => true);
    cleanup = registerDocumentEditorExitGuard(guard);
    await expect(allowDocumentEditorExit({ preserveEditors: true })).resolves.toBe(true);
    expect(guard).not.toHaveBeenCalled();
  });

  it('runs the exit guard for navigation that unmounts the editor', async () => {
    const guard = vi.fn(async () => true);
    cleanup = registerDocumentEditorExitGuard(guard);
    await expect(allowDocumentEditorExit()).resolves.toBe(true);
    expect(guard).toHaveBeenCalledTimes(1);
  });
});
