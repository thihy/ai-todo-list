import type { AIService, AIModel } from './types';
import { logger } from '../logger';

export function createAIService(): AIService {
  logger.info('AI service ready; native SDK sessions initialize on demand');
  return {
    health: () => ({ ok: true, mode: 'real' as const }),
    models: () => DEFAULT_MODEL_HINTS,
  };
}

const DEFAULT_MODEL_HINTS: AIModel[] = ['deepseek-chat', 'deepseek-reasoner'];
