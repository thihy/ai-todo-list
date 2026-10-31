import { randomUUID, createHash } from 'node:crypto';

export interface BackgroundJob {
  id: string; kind: string; status: string; ownerSession?: string;
}

export type JobStatus = 'running' | 'stopping' | 'completed' | 'failed' | 'killed';
export interface JobSnapshot {
  id: string; kind: string; status: JobStatus; ownerSession: string;
  startedAt: number; finishedAt?: number; error?: string;
  invocationId?: string;
}
export interface JobResult { content: Array<{ type: string; text?: string }>; details?: unknown }
type JobRunner = (signal: AbortSignal, update: (result: JobResult) => void) => Promise<JobResult>;
interface JobRecord extends JobSnapshot {
  controller: AbortController; done: Promise<void>; output: string;
  previousDigest: string; previousLength: number; total: number; cursor: number; details?: unknown;
}
const live = (job: JobSnapshot) => job.status === 'running' || job.status === 'stopping';
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

/** Each job owns its cancellation lifetime after the starting tool returns. */
export class BackgroundJobRegistry {
  private jobs = new Map<string, JobRecord>();
  constructor(private onSettled?: (job: JobSnapshot) => Promise<void> | void) {}

  start(ownerSession: string, kind: string, run: JobRunner, invocationId?: string): JobSnapshot {
    if (!ownerSession) throw new Error('Background job requires a conversation');
    if ([...this.jobs.values()].filter(live).length >= 32 || this.list(ownerSession).filter(live).length >= 8) {
      throw new Error('后台任务数量达到上限，请先停止或等待已有任务。');
    }
    while (this.jobs.size >= 256) {
      const oldest = [...this.jobs.values()].find(job => !live(job));
      if (!oldest) throw new Error('后台任务数量达到上限');
      this.jobs.delete(oldest.id);
    }
    const job: JobRecord = {
      id: `${kind}-${randomUUID()}`, kind, ownerSession, invocationId, status: 'running', startedAt: Date.now(),
      controller: new AbortController(), done: Promise.resolve(), output: '', previousDigest: digest(''), previousLength: 0, total: 0, cursor: 0,
    };
    this.jobs.set(job.id, job);
    const update = (result: JobResult) => {
      const text = result.content.filter(block => block.type === 'text').map(block => block.text ?? '').join('\n');
      // Pi streams cumulative output snapshots. Only append newly observed text.
      const currentDigest = digest(text);
      const delta = currentDigest === job.previousDigest ? ''
        : text.length >= job.previousLength && digest(text.slice(0, job.previousLength)) === job.previousDigest ? text.slice(job.previousLength)
          : `\n[output snapshot]\n${text}`;
      job.previousDigest = currentDigest; job.previousLength = text.length;
      job.total += delta.length;
      job.output = (job.output + delta).slice(-65536);
      job.details = result.details;
    };
    job.done = Promise.resolve().then(() => {
      job.controller.signal.throwIfAborted();
      return run(job.controller.signal, update);
    }).then(result => {
      update(result);
      job.status = job.controller.signal.aborted ? 'killed' : 'completed';
    }, error => {
      job.error = error instanceof Error ? error.message : String(error);
      job.status = job.controller.signal.aborted ? 'killed' : 'failed';
    }).then(() => {
      job.finishedAt = Date.now();
      if (this.onSettled) {
        // A notification failure must not turn settled execution into a live job.
        void Promise.resolve().then(() => this.onSettled!(this.snapshot(job))).catch(() => {});
      }
    });
    return this.snapshot(job);
  }

  private snapshot(job: JobRecord): JobSnapshot {
    const { id, kind, status, ownerSession, invocationId, startedAt, finishedAt, error } = job;
    return { id, kind, status, ownerSession, invocationId, startedAt, finishedAt, error };
  }
  private owned(id: string, ownerSession: string): JobRecord {
    const job = this.jobs.get(id);
    if (!job || job.ownerSession !== ownerSession) throw new Error('未找到当前会话的后台任务');
    return job;
  }
  list(ownerSession: string): JobSnapshot[] {
    return [...this.jobs.values()].filter(job => job.ownerSession === ownerSession).map(job => this.snapshot(job));
  }
  read(id: string, ownerSession: string) {
    const job = this.owned(id, ownerSession), start = job.total - job.output.length;
    const truncated = job.cursor < start;
    const output = job.output.slice(Math.max(0, job.cursor - start));
    job.cursor = job.total;
    return { ...this.snapshot(job), output, truncated, details: job.details };
  }
  kill(id: string, ownerSession: string): JobSnapshot {
    const job = this.owned(id, ownerSession);
    if (live(job)) { job.status = 'stopping'; job.controller.abort(); }
    return this.snapshot(job);
  }
  async wait(id: string, ownerSession: string, timeoutMs = 5000, signal?: AbortSignal): Promise<JobSnapshot> {
    const job = this.owned(id, ownerSession); signal?.throwIfAborted();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let aborted!: () => void;
    try {
      await Promise.race([job.done, new Promise<void>((resolve, reject) => {
        timer = setTimeout(resolve, Math.min(Math.max(0, timeoutMs), 30000));
        aborted = () => reject(signal?.reason ?? new Error('Job wait aborted'));
        signal?.addEventListener('abort', aborted, { once: true });
      })]);
      signal?.throwIfAborted(); return this.snapshot(job);
    } finally { if (timer) clearTimeout(timer); if (aborted) signal?.removeEventListener('abort', aborted); }
  }
  async stopConversation(ownerSession: string, invocationId?: string): Promise<void> {
    const jobs = [...this.jobs.values()].filter(job => job.ownerSession === ownerSession && (!invocationId || job.invocationId === invocationId) && live(job));
    for (const job of jobs) this.kill(job.id, ownerSession);
    await Promise.all(jobs.map(job => job.done));
  }
  async removeConversation(ownerSession: string): Promise<void> {
    await this.stopConversation(ownerSession);
    for (const job of this.jobs.values()) if (job.ownerSession === ownerSession) this.jobs.delete(job.id);
  }
}
export interface BackgroundJobService {
  list(caller: unknown): BackgroundJob[];
  kill(id: string, caller: unknown): unknown;
  wait(id: string, timeoutMs: number, caller: unknown): Promise<{ status: string }>;
}
export function ownedBackgroundJobs(service: BackgroundJobService | undefined, owner: unknown, conversationId: string): BackgroundJob[] {
  return !service || !owner ? [] : service.list(owner).filter(job => job.ownerSession === conversationId);
}
export async function stopBackgroundJobs(service: BackgroundJobService | undefined, owner: unknown, conversationId: string): Promise<void> {
  const live = ownedBackgroundJobs(service, owner, conversationId).filter(job => ['running', 'stopping'].includes(job.status));
  if (!service || !live.length) return;
  for (const job of live) service.kill(job.id, owner);
  const settled = await Promise.all(live.map(job => service.wait(job.id, 5000, owner)));
  if (settled.some(job => ['running', 'stopping'].includes(job.status))) throw new Error('后台任务仍在停止，请等待实际执行状态更新');
}
