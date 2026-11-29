import type { AIModel } from '../../shared/ai-types';

export type { AIModel };

export interface AIService {
  health(): { ok: boolean; mode: 'real' | 'shim' };

  models(): AIModel[];
}
