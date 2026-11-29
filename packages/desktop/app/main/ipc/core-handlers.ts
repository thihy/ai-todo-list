import type { ContributionDisposer } from '@ai-todo/kernel';
import {
  collectIpcHandlerContributions,
  registerHandlers,
  type IpcHandlerContribution,
} from './router';

export interface CoreHandlerBatch {
  capture(install: () => void): void;
  commit(): ContributionDisposer;
  readonly contributions: readonly IpcHandlerContribution[];
}

/**
 * Collect core handler groups without touching the live router, then commit
 * all of them as one atomic contribution batch.
 */
export function createCoreHandlerBatch(): CoreHandlerBatch {
  const contributions: IpcHandlerContribution[] = [];
  let committed = false;

  return {
    capture(install: () => void): void {
      if (committed) {
        throw new Error('core_handler_batch_already_committed');
      }
      contributions.push(...collectIpcHandlerContributions(install));
    },
    commit(): ContributionDisposer {
      if (committed) {
        throw new Error('core_handler_batch_already_committed');
      }
      committed = true;
      return registerHandlers(contributions);
    },
    get contributions(): readonly IpcHandlerContribution[] {
      return contributions;
    },
  };
}
