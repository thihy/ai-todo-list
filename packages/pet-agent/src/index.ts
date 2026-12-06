import { randomUUID } from 'node:crypto';
import type { Message, Work, Report, Notice, PetEvent, PetAgentOptions, Input } from './types.js';
export * from './types.js';
export class PetAgent {
  private active = new Map<string, { attemptId: string; abort: AbortController; promise: Promise<void> }>();
  private listeners = new Set<(event: PetEvent) => void>();
  private main = new Map<string, Promise<void>>();
  private commands: Promise<unknown> = Promise.resolve();
  private started = false;
  private draining = false;
  private timer?: ReturnType<typeof setTimeout>;
  private now: () => number;
  private id: () => string;
  constructor(private options: PetAgentOptions) {
    this.now = options.now ?? Date.now; this.id = options.id ?? randomUUID;
    if (!Number.isInteger(options.concurrency ?? 2) || (options.concurrency ?? 2) < 1) throw new Error('Invalid concurrency');
  }
  private serial<T>(command: () => Promise<T>): Promise<T> {
    const next = this.commands.then(command); this.commands = next.catch(() => {}); return next;
  }
  private timestamp(): string { return new Date(this.now()).toISOString(); }
  private emit(workId: string): void {
    const work = this.get(workId); if (!work) return;
    for (const listener of this.listeners) { try { listener({ type: 'work.changed', work }); } catch { /* observers cannot break state */ } }
  }
  subscribe(listener: (event: PetEvent) => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  list(conversationId?: string): Work[] { return Object.values(this.options.repository.read().works).filter(w => !conversationId || w.conversationId === conversationId); }
  get(id: string): Work | undefined { return this.options.repository.read().works[id]; }
  start(): void {
    if (this.started) return; this.started = true;
    this.options.repository.update(state => {
      for (const work of Object.values(state.works)) if (work.status === 'working') {
        const attempt = work.attempts.at(-1)!;
        attempt.endedAt = this.timestamp();
        attempt.reports.push({ kind: 'progress', text: 'Execution interrupted; resuming from persisted inputs and session history.' });
        work.status = 'queued'; work.continuation = true;
      }
    });
    this.schedule(); void this.drain();
    for (const message of Object.values(this.options.repository.read().pendingChat ?? {})) this.deliverChat(message);
  }
  private requireStarted(): void { if (!this.started) throw new Error('pet-agent is not started'); }
  accept(request: { message: Message; title: string; scope: string; tools?: string[] }): Promise<Work> {
    return this.serial(async () => {
      this.requireStarted();
      const existing = this.list().find(w => w.inputs.some(i => i.id === request.message.id));
      if (existing) return existing;
      if (!request.title.trim() || !request.scope.trim()) throw new Error('Title and scope are required');
      const authorization = await this.options.policy.accept({ ...request, tools: request.tools ?? [] });
      const work: Work = { id: this.id(), title: request.title, conversationId: request.message.conversationId,
        authorization, status: 'queued', inputs: [{ ...request.message, delivered: false }], attempts: [],
        continuation: false, createdAt: this.timestamp(), updatedAt: this.timestamp() };
      this.options.repository.update(state => { state.works[work.id] = work; state.messages[request.message.id] = request.message; });
      this.emit(work.id); this.schedule(); return this.get(work.id)!;
    });
  }
  /** Unlinked chat always goes to the main session; routing is an explicit main-agent decision. */
  receive(message: Message): Promise<void> {
    if (message.workId) return this.followUp(message.workId, message);
    return this.serial(async () => {
      this.requireStarted();
      if (this.options.repository.read().messages[message.id]) return;
      this.options.repository.update(state => { state.messages[message.id] = message; (state.pendingChat ??= {})[message.id] = message; });
      // Do not wait for the model inside the command queue: its tools can call accept/followUp.
      this.deliverChat(message);
    });
  }
  private deliverChat(message: Message): void {
    void this.enqueueMain(message.conversationId, async () => {
      if (!this.started) return;
      await this.options.conversation.respond(message);
      this.options.repository.update(state => { delete state.pendingChat?.[message.id]; });
    }).catch(error => {
      if (!this.started) return;
      this.queueNotice({ id: `chat-error:${message.id}`, conversationId: message.conversationId, kind: 'failure', text: String(error) });
    });
  }
  followUp(workId: string, message: Message): Promise<void> {
    return this.serial(async () => {
      this.requireStarted(); const work = this.get(workId);
      if (!work || work.conversationId !== message.conversationId) throw new Error('Unknown work in conversation');
      if (work.status === 'cancelled') throw new Error('Work was cancelled');
      if (work.inputs.some(i => i.id === message.id)) return;
      if (!await this.options.policy.followUp(work, message)) throw new Error('Follow-up requires additional authorization');
      const input: Input = { ...message, workId, delivered: false };
      this.options.repository.update(state => {
        const current = state.works[workId]; current.inputs.push(input); current.question = undefined;
        current.updatedAt = this.timestamp(); current.continuation = true;
        if (current.status !== 'working') current.status = 'queued';
        state.messages[message.id] = message;
      });
      const running = this.active.get(workId);
      if (running && this.options.executor.send) {
        try { await this.options.executor.send(workId, running.attemptId, input); this.acknowledge(workId, running.attemptId, [input.id]); }
        catch { /* persisted input retries on the next turn */ }
      }
      this.emit(workId); this.schedule();
    });
  }
  clarify(message: Message, candidates: string[]): void {
    const works = candidates.map(id => this.get(id)).filter(w => w?.conversationId === message.conversationId);
    this.queueNotice({ id: `clarify:${message.id}`, conversationId: message.conversationId,
      kind: 'clarification', text: `请确认要继续哪项工作：${works.map(w => `${w!.title} (${w!.id})`).join('；')}` });
  }
  retry(workId: string): void {
    this.requireStarted(); const work = this.get(workId);
    if (!work || !['failed', 'blocked'].includes(work.status)) throw new Error('Work cannot be retried');
    this.options.repository.update(state => { state.works[workId].status = 'queued'; state.works[workId].continuation = true; });
    this.emit(workId); this.schedule();
  }
  cancel(workId: string): void {
    this.requireStarted();
    this.options.repository.update(state => {
      const work = state.works[workId]; if (!work) throw new Error('Unknown work');
      work.status = 'cancelled'; work.question = undefined; work.updatedAt = this.timestamp();
      for (const receipt of Object.values(state.outbox)) if (receipt.notice.workId === workId && !receipt.sent) receipt.sent = true;
    });
    this.active.get(workId)?.abort.abort(); this.emit(workId);
  }
  private acknowledge(workId: string, attemptId: string, ids: string[]): void {
    this.options.repository.update(state => {
      const work = state.works[workId];
      if (work.status === 'cancelled' || work.attempts.at(-1)?.id !== attemptId) return;
      for (const input of work.inputs) if (ids.includes(input.id)) input.delivered = true;
    });
  }
  private report(workId: string, attemptId: string, report: Report): void {
    this.options.repository.update(state => {
      const work = state.works[workId], attempt = work.attempts.find(a => a.id === attemptId);
      if (!attempt) return; attempt.reports.push(report);
      if (work.status === 'cancelled' || work.attempts.at(-1)?.id !== attemptId || !this.started) return;
      if (report.kind !== 'progress') {
        work.status = report.question ? 'attention' : report.kind; work.question = report.question;
        if (report.kind !== 'waiting' || report.question) {
          const notice: Notice = { id: `${attemptId}:${attempt.reports.length}`, workId,
            conversationId: work.conversationId, text: report.question ?? report.text,
            kind: report.question ? 'attention' : report.kind === 'ready' ? 'result' : 'failure' };
          state.outbox[notice.id] = { notice, sent: false, attempts: 0, nextAt: this.now() };
        }
      }
      work.updatedAt = this.timestamp();
    });
    this.emit(workId); void this.drain();
  }
  private schedule(): void {
    if (!this.started) return;
    const limit = this.options.concurrency ?? 2;
    const queued = this.list().filter(w => w.status === 'queued' && !this.active.has(w.id)).sort((a,b) => Number(b.continuation) - Number(a.continuation));
    for (const work of queued) {
      if (this.active.size >= limit + (work.continuation ? 1 : 0)) continue;
      const attemptId = this.id(), abort = new AbortController();
      this.options.repository.update(state => {
        const w = state.works[work.id]; w.status = 'working'; w.continuation = false;
        w.attempts.push({ id: attemptId, startedAt: this.timestamp(), reports: [] });
      });
      const current = this.get(work.id)!;
      const promise = Promise.resolve().then(() => this.options.executor.run({
        work: current, attemptId, inputs: current.inputs.filter(i => !i.delivered), signal: abort.signal,
        acknowledge: ids => this.acknowledge(work.id, attemptId, ids), report: report => this.report(work.id, attemptId, report),
      })).catch(error => { if (!abort.signal.aborted) this.report(work.id, attemptId, { kind: 'failed', text: String(error) }); })
        .finally(() => {
          this.options.repository.update(state => {
            const w = state.works[work.id]; const attempt = w.attempts.find(a => a.id === attemptId)!;
            attempt.endedAt = this.timestamp();
            if (w.status !== 'cancelled' && w.attempts.at(-1)?.id === attemptId) {
              if (w.inputs.some(i => !i.delivered) && !['failed', 'blocked', 'attention'].includes(w.status)) { w.status = 'queued'; w.continuation = true; }
              else if (w.status === 'working' && this.started) w.status = 'waiting';
            }
          });
          this.active.delete(work.id); this.emit(work.id); this.schedule();
        });
      this.active.set(work.id, { attemptId, abort, promise }); this.emit(work.id);
    }
  }
  private enqueueMain(id: string, action: () => Promise<void>): Promise<void> {
    const next = (this.main.get(id) ?? Promise.resolve()).catch(() => {}).then(action);
    this.main.set(id, next); return next;
  }
  private queueNotice(notice: Notice): void {
    this.options.repository.update(state => { state.outbox[notice.id] ??= { notice, attempts: 0, sent: false, nextAt: this.now() }; });
    void this.drain();
  }
  private async drain(): Promise<void> {
    if (this.draining || !this.started) return; this.draining = true;
    try {
      for (const receipt of Object.values(this.options.repository.read().outbox)) {
        if (receipt.sent || receipt.attempts >= (this.options.maxDeliveryAttempts ?? 5) || receipt.nextAt > this.now()) continue;
        const work = receipt.notice.workId ? this.get(receipt.notice.workId) : undefined;
        if (work?.status === 'cancelled') continue;
        try {
          await this.enqueueMain(receipt.notice.conversationId, async () => {
            if (!this.started) throw new Error('Delivery interrupted by shutdown');
            if (receipt.notice.workId && this.get(receipt.notice.workId)?.status === 'cancelled') return;
            await this.options.conversation.notify(receipt.notice);
          });
          this.options.repository.update(state => { state.outbox[receipt.notice.id].sent = true; });
        } catch (error) {
          this.options.repository.update(state => {
            const r = state.outbox[receipt.notice.id]; r.attempts++; r.error = String(error); r.nextAt = this.now() + Math.min(60000, 1000 * 2 ** r.attempts);
          });
          for (const listener of this.listeners) {
            try {
              listener({ type: 'delivery.failed', notice: receipt.notice, error: String(error) });
            } catch {
              // A diagnostic listener must not interrupt outbox retries.
            }
          }
        }
      }
    } finally {
      this.draining = false;
      if (this.started) {
        const next = Object.values(this.options.repository.read().outbox).filter(r => !r.sent && r.attempts < (this.options.maxDeliveryAttempts ?? 5));
        if (next.length) { clearTimeout(this.timer); this.timer = setTimeout(() => void this.drain(), Math.max(20, Math.min(...next.map(r => r.nextAt)) - this.now())); this.timer.unref?.(); }
      }
    }
  }
  /** Wait for foreground conversation only, never for long-running workers. */
  async flushConversation(): Promise<void> { await this.commands; await Promise.allSettled([...this.main.values()]); }
  async close(): Promise<void> {
    this.started = false; clearTimeout(this.timer);
    for (const run of this.active.values()) run.abort.abort();
    await this.options.executor.close?.();
    await this.options.conversation.close?.();
    await Promise.allSettled([...this.active.values()].map(r => r.promise));
    await this.flushConversation();
  }
}
