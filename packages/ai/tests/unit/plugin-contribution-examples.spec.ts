import { describe, expect, it, vi } from 'vitest';
import type { AICapabilityPack } from '@ai-todo/contracts';
import { AIContributionHost } from '../../src/index.js';

const pack = {
  tools: [{
    name: 'demo_lookup',
    description: 'Look up a demo record.',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
    },
    permissionTier: 'auto',
    execute: vi.fn((args: unknown) => ({ args })),
  }],
  prompts: [{
    id: 'demo-prompt',
    content: 'Use demo_lookup only when the user asks for a demo record.',
    order: 10,
  }],
  presentations: [{
    id: 'demo-presentation',
    toolName: 'demo_lookup',
    presentCall: (args: unknown) => ({ title: 'Demo lookup', args }),
  }],
} satisfies AICapabilityPack;

describe('documented AI contribution examples', () => {
  it('registers and disposes a type-checked capability pack', async () => {
    const host = new AIContributionHost();
    const dispose = host.registerPack(pack);

    expect(host.turnSnapshot()).toMatchObject({
      tools: [{ name: 'demo_lookup', permissionTier: 'auto' }],
      prompts: [{ id: 'demo-prompt' }],
    });
    await dispose();
    expect(host.turnSnapshot().tools).toEqual([]);
  });
});
