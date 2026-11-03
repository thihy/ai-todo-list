import { z } from 'zod';

/** Display-only native lifecycle record. Never inserted into model messages. */
export const aiCompactionNoticeSchema = z.object({
  id: z.string().min(1),
  phase: z.enum(['start', 'end']),
  at: z.number().finite().nonnegative(),
  startedAt: z.number().finite().nonnegative().optional(),
  outcome: z.enum(['completed', 'failed', 'cancelled', 'skipped']).optional(),
  message: z.string().optional(),
});
export type AICompactionNotice = z.infer<typeof aiCompactionNoticeSchema>;
export const COMPACTION_NOTICE_ENTRY = 'ui-context-compaction';
