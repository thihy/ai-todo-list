/** A drawing is a selected document in the task workspace, never a separate page. */
export function drawingWorkspaceHash(todoId: string, drawingId?: string): string {
  return `#/todo/${todoId}${drawingId ? `?drawing=${encodeURIComponent(drawingId)}` : ''}`;
}
