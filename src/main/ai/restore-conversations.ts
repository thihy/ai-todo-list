import type { ConversationStore } from '../files/conversation-store';
import type { LegacyTranscriptStore } from './legacy-transcripts';
import { foldHistory } from './runtime';

/** Backfill only verified on-disk conversation identities, leaving tasks untouched. */
export async function restoreHistoricalConversations(store: LegacyTranscriptStore,
  conversations: Pick<ConversationStore, 'get' | 'restoreFromHistory'>,
  failed: (id: string, error: unknown) => void,
): Promise<number> {
  let restored = 0;
  for (const id of await store.ids()) {
    if (conversations.get(id)) continue;
    try {
      const transcript = await store.load(id); if (!transcript) continue;
      const first = foldHistory(transcript.events).find(turn => turn.type === 'user');
      const title = first?.type === 'user' ? first.text.replace(/\s+/g, ' ').trim().slice(0, 36) : '';
      if (conversations.restoreFromHistory({ id, title: title || '未命名历史对话', createdAt: transcript.createdAt })) restored++;
    } catch (error) { failed(id, error); }
  }
  return restored;
}
