import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DuplicateContributionError,
  createApplicationRuntime,
  type ApplicationRuntime,
} from '@ai-todo/kernel';
import type {
  AICapabilityPack,
  AIToolContribution,
} from '@ai-todo/contracts';
import {
  AIContributionHost,
  InvalidAIContributionError,
} from '../../src/index.js';

const applicationRuntimes: ApplicationRuntime[] = [];

async function createHost(
  host = new AIContributionHost(),
): Promise<{ application: ApplicationRuntime; host: AIContributionHost }> {
  const application = await createApplicationRuntime();
  applicationRuntimes.push(application);
  return { application, host };
}

afterEach(async () => {
  for (const runtime of applicationRuntimes.splice(0).reverse()) {
    await runtime.dispose();
  }
});

function tool(
  name: string,
  permissionTier: AIToolContribution['permissionTier'] = 'auto',
): AIToolContribution {
  return {
    name,
    description: `${name} description`,
    parameters: { type: 'object' },
    permissionTier,
    execute: vi.fn(async () => ({ name })),
  };
}

describe('AI capability contributions', () => {
  it('registers tools, prompt fragments, skills, and presentation as one pack', async () => {
    const { application, host } = await createHost();
    const dispose = host.register(application.ctx, {
      tools: [tool('demo_echo')],
      prompts: [
        { id: 'prompt-late', content: 'late', order: 20 },
        { id: 'prompt-early', content: 'early', order: 10 },
      ],
      skills: [{
        id: 'skill-demo',
        name: 'demo',
        description: 'Demo skill',
        instructions: 'Do the demo.',
      }],
      presentations: [{
        id: 'present-demo',
        toolName: 'demo_echo',
        presentCall: args => ({ kind: 'demo-call', args }),
        presentResult: (_args, result) => ({ kind: 'demo-result', result }),
      }],
    }, 'demo capabilities');

    expect(host.activeTools()).toMatchObject([{ name: 'demo_echo', permissionTier: 'auto' }]);
    expect(host.activePrompts().map(prompt => prompt.id)).toEqual([
      'prompt-early',
      'prompt-late',
    ]);
    expect(host.activeSkills()).toMatchObject([{ name: 'demo' }]);

    const result = await host.executeTool(
      'demo_echo',
      { text: 'hello' },
      { signal: new AbortController().signal },
    );
    expect(result).toMatchObject({
      ok: true,
      history: {
        toolName: 'demo_echo',
        call: { kind: 'demo-call', args: { text: 'hello' } },
        result: {
          kind: 'demo-result',
          result: { isError: false, value: { name: 'demo_echo' } },
        },
      },
    });

    await dispose();
    expect(host.turnSnapshot().tools).toEqual([]);
  });

  it('removes unloaded tools from new turn snapshots while history stays renderable', async () => {
    const { application, host } = await createHost();
    const dispose = host.register(application.ctx, {
      tools: [tool('history_tool')],
      presentations: [{
        id: 'present-history',
        toolName: 'history_tool',
        presentCall: args => ({ title: 'Recorded call', args }),
        presentResult: (_args, result) => ({
          title: result.isError ? 'Recorded failure' : 'Recorded result',
          result,
        }),
      }],
    });

    const execution = await host.executeTool(
      'history_tool',
      { id: 42 },
      { signal: new AbortController().signal },
    );
    expect(execution.ok).toBe(true);
    if (!execution.ok) throw new Error('history execution unexpectedly failed');
    const history = execution.history;

    await dispose();
    expect(host.turnSnapshot().tools).toEqual([]);
    await expect(host.executeTool(
      'history_tool',
      {},
      { signal: new AbortController().signal },
    )).resolves.toMatchObject({
      ok: false,
      code: 'ai_tool_unavailable',
    });
    expect(history).toMatchObject({
      call: { title: 'Recorded call', args: { id: 42 } },
      result: { title: 'Recorded result' },
    });
  });

  it('denies tools without explicit host approval above the auto tier', async () => {
    const { application, host } = await createHost();
    const execute = vi.fn();
    const contribution = tool('destructive_demo', 'block');
    contribution.execute = execute;
    host.register(application.ctx, { tools: [contribution] });

    await expect(host.executeTool(
      'destructive_demo',
      { id: 'target' },
      { signal: new AbortController().signal },
    )).resolves.toMatchObject({
      ok: false,
      code: 'ai_tool_permission_denied',
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it('applies an explicit host policy before executing a blocked tool', async () => {
    const authorizeTool = vi.fn((request: { tool: { name: string } }) => (
      request.tool.name === 'approved_demo'
    ));
    const { application, host } = await createHost(
      new AIContributionHost({ authorizeTool }),
    );
    const execute = vi.fn(async () => ({ approved: true }));
    host.register(application.ctx, {
      tools: [{ ...tool('approved_demo', 'block'), execute }],
    });

    const result = await host.executeTool(
      'approved_demo',
      {},
      { signal: new AbortController().signal },
    );
    expect(result).toMatchObject({ ok: true, value: { approved: true } });
    expect(authorizeTool).toHaveBeenCalledWith(expect.objectContaining({
      tool: expect.objectContaining({
        name: 'approved_demo',
        permissionTier: 'block',
      }),
    }));
    expect(execute).toHaveBeenCalledOnce();
  });

  it('rolls back the whole pack when a later category collides', async () => {
    const host = new AIContributionHost();
    const first = host.registerPack({
      prompts: [{ id: 'shared-id', content: 'first' }],
    });

    expect(() => host.registerPack({
      tools: [tool('new_tool')],
      prompts: [{ id: 'shared-id', content: 'collision' }],
    })).toThrow(DuplicateContributionError);
    expect(host.activeTools()).toEqual([]);
    expect(host.activePrompts()).toMatchObject([{ id: 'shared-id', content: 'first' }]);
    await first();
  });

  it('rejects a tool without a host-owned permission tier', () => {
    const host = new AIContributionHost();
    const invalid = {
      ...tool('invalid_tier'),
      permissionTier: undefined,
    } as unknown as AIToolContribution;

    expect(() => host.registerPack({ tools: [invalid] })).toThrow(
      InvalidAIContributionError,
    );
    expect(host.activeTools()).toEqual([]);
  });

  it('rejects an MCP timeout outside the host transport limits', () => {
    const host = new AIContributionHost();
    expect(() => host.registerPack({
      mcpServers: [{
        id: 'invalid-timeout',
        name: 'invalid-timeout',
        version: '1',
        timeoutMs: 121_000,
        start: async () => ({
          url: 'http://127.0.0.1:1/mcp',
          close: () => undefined,
        }),
      }],
    })).toThrow(InvalidAIContributionError);
  });

  it('keeps a failed pack atomic across every contribution category', () => {
    const host = new AIContributionHost();
    const pack: AICapabilityPack = {
      tools: [tool('atomic_tool')],
      prompts: [{ id: 'atomic-prompt', content: 'prompt' }],
      skills: [{
        id: 'atomic-skill',
        name: 'atomic',
        description: 'atomic skill',
      }],
      presentations: [{
        id: 'atomic-presentation',
        toolName: 'not a tool name',
      }],
    };

    expect(() => host.registerPack(pack)).toThrow(InvalidAIContributionError);
    expect(host.activeTools()).toEqual([]);
    expect(host.activePrompts()).toEqual([]);
    expect(host.activeSkills()).toEqual([]);
  });
});
