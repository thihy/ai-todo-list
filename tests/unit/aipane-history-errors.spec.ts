import { describe, expect, it } from 'vitest';
import { mergeHistoryWithLocalErrors } from '../../packages/ai/src/renderer/panes/AIPane';

describe('AI history error merging', () => {
  it('does not append errors that were themselves loaded from history', () => {
    const history = [
      {
        id: 'user',
        user: 'hi',
        blocks: [],
        status: 'done' as const,
        origin: 'history' as const,
      },
      {
        id: 'history-error',
        user: '',
        blocks: [],
        status: 'error' as const,
        error: 'Connection error.',
        origin: 'history' as const,
      },
    ];

    expect(mergeHistoryWithLocalErrors(history, history)).toEqual(history);
  });

  it('keeps a genuinely local failure that history never recorded', () => {
    const history = [{
      id: 'user',
      user: 'hi',
      blocks: [],
      status: 'done' as const,
      origin: 'history' as const,
    }];
    const local = {
      id: 'local-error',
      user: 'hi',
      blocks: [],
      status: 'error' as const,
      error: 'Connection error.',
    };

    expect(mergeHistoryWithLocalErrors(history, [history[0], local])).toEqual([
      local,
    ]);
  });
});
