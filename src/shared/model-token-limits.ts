export interface ModelTokenLimits {
  contextWindow: number;
  maxTokens: number;
}

export const DEFAULT_MODEL_TOKEN_LIMITS: Readonly<ModelTokenLimits> = Object.freeze({ contextWindow: 128000, maxTokens: 8192 });

/** Exact token counts shared by settings, Pi metadata and the editor. */
export function resolveModelTokenLimits(input?: Partial<ModelTokenLimits>): ModelTokenLimits {
  if (input !== undefined && (!input || typeof input !== 'object' || Array.isArray(input))) throw new Error('模型容量配置格式无效');
  const limits = { contextWindow: input?.contextWindow === undefined ? DEFAULT_MODEL_TOKEN_LIMITS.contextWindow : input.contextWindow,
    maxTokens: input?.maxTokens === undefined ? DEFAULT_MODEL_TOKEN_LIMITS.maxTokens : input.maxTokens };
  if (!Number.isSafeInteger(limits.contextWindow) || limits.contextWindow <= 0) throw new Error('上下文上限必须是正整数（token）');
  if (!Number.isSafeInteger(limits.maxTokens) || limits.maxTokens <= 0) throw new Error('最大输出长度必须是正整数（token）');
  if (limits.maxTokens >= limits.contextWindow) throw new Error('最大输出长度必须小于上下文上限');
  return limits;
}

/** Old or hand-edited settings must not prevent application startup. */
export function normaliseModelTokenLimits(input?: Partial<ModelTokenLimits>): ModelTokenLimits {
  try { return resolveModelTokenLimits(input); } catch { return { ...DEFAULT_MODEL_TOKEN_LIMITS }; }
}

export function validateModelLimitsMap(input: Record<string, ModelTokenLimits>): Record<string, ModelTokenLimits> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('模型容量配置格式无效');
  return Object.fromEntries(Object.entries(input).map(([key, limits]) => [key, resolveModelTokenLimits(limits)]));
}
