export interface AIContextSnapshot {
  revision: number;
  tokens: number;
  capacity: number;
  percent: number;
  estimated: boolean;
  compaction: 'idle' | 'compacting' | 'ready' | 'error';
  message?: string;
}
