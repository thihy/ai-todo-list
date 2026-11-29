import type { AppEvent } from './todo-list-api';
import { GENERATED_RENDERER_PUSH_EVENTS } from './generated/renderer-manifests';

export const APP_EVENTS = [
  ...new Set(GENERATED_RENDERER_PUSH_EVENTS),
] as AppEvent[];

const DECLARED_APP_EVENTS: ReadonlySet<string> = new Set(APP_EVENTS);

export function isDeclaredAppEvent(event: unknown): event is AppEvent {
  return typeof event === 'string' && DECLARED_APP_EVENTS.has(event);
}
