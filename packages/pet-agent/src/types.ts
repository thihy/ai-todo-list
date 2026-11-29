export type WorkStatus = 'queued' | 'working' | 'waiting' | 'attention' | 'ready' | 'blocked' | 'failed' | 'cancelled';
export interface Message { id: string; conversationId: string; text: string; workId?: string }
export interface Authorization { scope: string; tools: string[]; reference: string }
export interface Input extends Message { delivered: boolean }
export interface Report { kind: 'progress' | 'waiting' | 'ready' | 'blocked' | 'failed'; text: string; question?: string }
export interface Attempt { id: string; startedAt: string; endedAt?: string; reports: Report[] }
export interface Work {
  id: string; title: string; conversationId: string; authorization: Authorization;
  status: WorkStatus; inputs: Input[]; attempts: Attempt[]; question?: string;
  continuation: boolean; createdAt: string; updatedAt: string;
}
export interface Notice { id: string; conversationId: string; workId?: string; text: string; kind: 'result' | 'attention' | 'failure' | 'clarification' }
export interface Receipt { notice: Notice; sent: boolean; attempts: number; nextAt: number; error?: string }
export interface State { version: 1; works: Record<string, Work>; messages: Record<string, Message>; outbox: Record<string, Receipt>; pendingChat?: Record<string, Message> }
export interface Repository {
  read(): State;
  /** Commit atomically or throw without changing the previous state. Must reject concurrent writers. */
  update(change: (state: State) => void): void;
}
export interface Execution {
  work: Work; attemptId: string; inputs: Input[]; signal: AbortSignal;
  acknowledge(ids: string[]): void;
  report(report: Report): void;
}
export interface Executor {
  /** Resolve only when this turn and its background work have settled. */
  run(execution: Execution): Promise<void>;
  /** Optional live steering; acknowledge only after durable session delivery. */
  send?(workId: string, attemptId: string, input: Input): Promise<void>;
  close?(): Promise<void>;
}
export interface ConversationRuntime {
  respond(message: Message): Promise<void>;
  notify(notice: Notice): Promise<void>;
  close?(): Promise<void>;
}
export interface AuthorizationPolicy {
  accept(request: { title: string; message: Message; scope: string; tools: string[] }): Promise<Authorization>;
  followUp(work: Work, message: Message): Promise<boolean>;
}
export type PetEvent = { type: 'work.changed'; work: Work } | { type: 'delivery.failed'; notice: Notice; error: string };
export interface PetAgentOptions {
  repository: Repository; executor: Executor; conversation: ConversationRuntime; policy: AuthorizationPolicy;
  concurrency?: number; maxDeliveryAttempts?: number; now?: () => number; id?: () => string;
}
