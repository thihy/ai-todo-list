import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AgentSession } from '@earendil-works/pi-coding-agent';
import { estimateTokens } from '@earendil-works/pi-coding-agent';
import type { AIContextSnapshot } from '../../shared/ai-context';

interface Prefix {
  ids: string[];
  messages: AgentMessage[];
  tokens: number;
  model: string;
}
const modelKey = (session: AgentSession) => `${session.model?.api}:${session.model?.baseUrl}:${session.model?.id}`;

/** A detached summary never mutates the live loop. Only beforeUserTurn may
 * publish a native checkpoint, preserving the exact suffix by entry identity. */
export class AsyncContextCompactor {
  private revision = 0;
  private state: AIContextSnapshot['compaction'] = 'idle';
  private message: string | undefined;
  private baseline: Prefix | undefined;
  private ready: { prefix: Prefix; summary: string } | undefined;
  private controller: AbortController | undefined;
  private attempted = '';
  private disposed = false;
  private off: () => void;
  constructor(private session: AgentSession,
    private summarize: (messages: AgentMessage[], signal: AbortSignal) => Promise<string>,
    private notify: (snapshot: AIContextSnapshot) => void) {
    this.off = session.subscribe(event => {
      if (event.type === 'message_end' || event.type === 'turn_end') {
        // Persistence follows message_end listeners; defer only observation,
        // never return the summary promise to the agent's awaited listeners.
        queueMicrotask(() => { if (!this.disposed) { this.maybeStart(); this.changed(); } });
      }
    });
  }
  snapshot(): AIContextSnapshot {
    const native = this.session.getContextUsage();
    const capacity = this.session.model?.contextWindow ?? 128000;
    const tokens = native?.tokens ?? this.session.messages.reduce((sum, message) => sum + estimateTokens(message), 0)
      + Math.ceil(this.session.systemPrompt.length / 4) + Math.ceil(JSON.stringify(this.session.agent.state.tools).length / 4);
    return { revision: this.revision, tokens, capacity, percent: capacity > 0 ? tokens / capacity * 100 : 0,
      estimated: native?.tokens == null || this.session.messages.at(-1)?.role !== 'assistant', compaction: this.state, ...(this.message ? { message: this.message } : {}) };
  }
  private changed() { this.revision++; this.notify(this.snapshot()); }
  private capture(): Prefix {
    return { ids: this.session.sessionManager.getBranch().map(entry => entry.id), messages: structuredClone(this.session.messages), tokens: this.snapshot().tokens, model: modelKey(this.session) };
  }
  beforeUserTurn() {
    if (this.session.isStreaming) throw new Error('Cannot switch context during an active loop');
    this.applyReady();
    this.baseline = this.capture();
    this.maybeStart();
    this.changed();
  }
  request() {
    if (this.state === 'compacting' || this.state === 'ready') return;
    this.baseline = this.capture();
    this.maybeStart(true);
  }
  private maybeStart(force = false) {
    const prefix = this.baseline;
    if (!prefix?.messages.length || this.disposed || this.state === 'compacting' || this.state === 'ready') return;
    if (!force && this.snapshot().percent < 80) return;
    const signature = `${prefix.model}:${prefix.ids.at(-1)}`;
    if (!force && signature === this.attempted) return;
    this.attempted = signature;
    const controller = new AbortController(); this.controller = controller;
    this.state = 'compacting'; this.message = undefined; this.changed();
    const timeout = setTimeout(() => controller.abort(new Error('后台压缩超时，保留原上下文。')), 90000);
    let onAbort!: () => void;
    const aborted = new Promise<never>((_resolve, reject) => { onAbort = () => reject(controller.signal.reason ?? new Error('后台压缩已取消')); controller.signal.addEventListener('abort', onAbort, { once: true }); });
    void Promise.race([this.summarize(prefix.messages, controller.signal), aborted]).then(summary => {
      if (this.disposed || controller.signal.aborted || this.controller !== controller) return;
      if (!summary.trim() || Math.ceil(summary.length / 4) >= prefix.messages.reduce((sum, message) => sum + estimateTokens(message), 0)) throw new Error('摘要未缩短上下文，保留原上下文。');
      this.ready = { prefix, summary }; this.state = 'ready'; this.message = undefined;
    }).catch(error => {
      if (this.disposed || this.controller !== controller) return;
      this.state = 'error'; this.message = `后台压缩失败，当前对话继续使用原上下文。${(error as Error).message}`;
    }).finally(() => {
      clearTimeout(timeout);
      controller.signal.removeEventListener('abort', onAbort);
      if (this.controller === controller) { this.controller = undefined; if (!this.disposed) this.changed(); }
    });
  }
  private applyReady() {
    const ready = this.ready;
    if (!ready) return;
    const branch = this.session.sessionManager.getBranch();
    if (ready.prefix.model !== modelKey(this.session) || !ready.prefix.ids.every((id, index) => branch[index]?.id === id)) {
      this.ready = undefined; this.state = 'error'; this.message = '历史分支或模型已变化，已丢弃过期摘要。'; return;
    }
    const firstKept = branch[ready.prefix.ids.length];
    if (!firstKept) return; // Keep the ready prefix until a suffix exists.
    this.session.sessionManager.appendCompaction(ready.summary, firstKept.id, ready.prefix.tokens, { source: 'async-context', prefixEnd: ready.prefix.ids.at(-1) });
    this.session.agent.state.messages = this.session.sessionManager.buildSessionContext().messages;
    this.ready = undefined; this.state = 'idle'; this.message = undefined;
  }
  cancel() {
    this.controller?.abort(); this.controller = undefined; this.ready = undefined;
    this.state = 'idle'; this.message = undefined; this.changed();
  }
  dispose() { this.disposed = true; this.controller?.abort(); this.controller = undefined; this.ready = undefined; this.off(); }
}
