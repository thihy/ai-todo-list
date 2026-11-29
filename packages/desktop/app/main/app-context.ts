import type { ULID } from '../shared/todo-types';

export type FocusKind =
  // 文档的身份是**文件名**（schema v21 之后没有 task_documents 行了）。
  // 标签会改，文件名只在文件真的被搬走时才变 —— 所以焦点指向文件名，
  // AI 才能确定地读回同一篇文档。
  | { kind: 'document'; todoId: ULID; documentFileName: string; documentKind: string; documentTitle: string | null }
  | { kind: 'drawing'; todoId: ULID; drawingId: ULID; drawingTitle: string | null }
  | { kind: 'task'; todoId: ULID; taskTitle: string | null }
  | null;

let current: FocusKind = null;

export function getFocus(): FocusKind {
  return current;
}

/** Replace the focus pointer. Pass null to clear. The renderer pushes this on
 *  every selection change (tab switch, drawing select, fullscreen enter) so
 *  the AI's view of "what's open" matches the user's view without lag. */
export function setFocus(next: FocusKind): void {
  current = next;
}

/** Reset focus on app exit (test fixture hygiene). */
export function clearFocus(): void {
  current = null;
}
