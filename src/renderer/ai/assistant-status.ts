import { useSyncExternalStore } from 'react';
import type { AIContextSnapshot } from '../../shared/ai-context';

type Status = { conversationId: string | null; context?: AIContextSnapshot; tokensPerSecond?: number };
let current: Status = { conversationId: null };
const records = new Map<string, Omit<Status, 'conversationId'>>();
const listeners = new Set<() => void>();
function publish() { for (const listener of listeners) listener(); }
export function setActiveAssistant(id: string | null) {
  if (current.conversationId === id) return;
  current = { conversationId: id, ...(id ? records.get(id) : {}) }; publish();
}
export function updateAssistantContext(id: string, context: AIContextSnapshot) {
  const previous = records.get(id) ?? {};
  if ((previous.context?.revision ?? -1) > context.revision) return;
  if (JSON.stringify(previous.context) === JSON.stringify(context)) return;
  records.set(id, { ...previous, context });
  if (current.conversationId === id) { current = { conversationId: id, ...records.get(id) }; publish(); }
}
export function updateAssistantSpeed(id: string, tokensPerSecond?: number) {
  const previous = records.get(id) ?? {};
  if (previous.tokensPerSecond === tokensPerSecond) return;
  records.set(id, { ...previous, tokensPerSecond });
  if (current.conversationId === id) { current = { conversationId: id, ...records.get(id) }; publish(); }
}
export const useAssistantStatus = () => useSyncExternalStore(callback => { listeners.add(callback); return () => { listeners.delete(callback); }; }, () => current, () => current);
