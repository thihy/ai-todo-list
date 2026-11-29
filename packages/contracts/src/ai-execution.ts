import type { AIContextSnapshot } from './ai-context';

export interface AIExecutionSnapshot {
  context?: AIContextSnapshot;
  revision: number;
  agentRunning?: boolean;
  invocations: Array<{ invocationId: string; startedAt: number; phase: 'running' | 'stopping' }>;
  jobs?: Array<{ id: string; kind: string; status: string }>;
}
