import { estimateTokens, type AgentSession } from '@earendil-works/pi-coding-agent';
import type { AIContextSnapshot } from '../../shared/ai-context';
import { DEFAULT_MODEL_TOKEN_LIMITS } from '../../shared/model-token-limits';

/** Observes Pi state only. Scheduling, summaries and context mutation belong to Pi. */
export class SdkContextStatus {
  private revision = 0;
  private state: AIContextSnapshot['compaction'] = 'idle';
  private message: string | undefined;
  private disposed = false;
  private off: () => void;

  constructor(private session: AgentSession, notify: (snapshot: AIContextSnapshot) => void) {
    this.off = session.subscribe(event => {
      if (event.type === 'compaction_start') {
        this.state = 'compacting'; this.message = undefined;
      } else if (event.type === 'compaction_end') {
        this.state = event.errorMessage ? 'error' : event.result ? 'ready' : 'idle';
        this.message = event.errorMessage ?? (event.aborted ? '压缩已取消，保留原上下文。' : undefined);
      } else if (!['message_end', 'turn_end', 'agent_settled', 'model_change'].includes(event.type)) return;
      // Pi persists message_end after notifying listeners; observe after persistence.
      queueMicrotask(() => { if (!this.disposed) { this.revision++; notify(this.snapshot()); } });
    });
  }

  snapshot(): AIContextSnapshot {
    const usage = this.session.getContextUsage();
    const capacity = usage?.contextWindow ?? this.session.model?.contextWindow ?? DEFAULT_MODEL_TOKEN_LIMITS.contextWindow;
    const tokens = usage?.tokens ?? this.session.messages.reduce((sum, message) => sum + estimateTokens(message), 0);
    return { revision: this.revision, tokens, capacity, percent: capacity > 0 ? tokens / capacity * 100 : 0,
      estimated: usage?.tokens == null || this.session.messages.at(-1)?.role !== 'assistant'
        || this.session.messages.at(-1)?.role === 'assistant' && !this.session.messages.some(message => message.role === 'assistant' && message.usage.totalTokens > 0),
      compaction: this.state, ...(this.message ? { message: this.message } : {}) };
  }

  dispose() { this.disposed = true; this.off(); }
}
