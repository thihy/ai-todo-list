import { describe, it, expect, vi } from 'vitest';
import { Value } from 'typebox/value';
import { createSdkDomainTools, businessParameterSchema } from '../../packages/desktop/app/main/ai/sdk-domain-tools';
import type { DomainToolDeps } from '../../packages/desktop/app/main/ai/domain-types';
import { AIContributionHost } from '@ai-todo/ai';

describe('SDK business tools', () => {
  async function fixture(allowed = true, withAutomation = true) {
    let row: unknown;
    const create = vi.fn((args: unknown) => { row = { id: 'fixture-task-id', ...args as object }; return row; });
    const search = vi.fn(() => []);
    const authorize = vi.fn(async () => allowed);
    const automation = {
      available: true,
      snapshot: vi.fn(() => ({ automations: [], runs: [] })),
      save: vi.fn(),
      remove: vi.fn(),
      startRun: vi.fn(),
    };
    const deps = { repo: { create, search, get: () => row }, settings: {}, conversations: {}, drawings: {}, md: { writeBody: vi.fn() }, db: {}, attachmentsDir: '' } as unknown as DomainToolDeps;
    const services = {
      get: (key: string) => key === 'automation' && withAutomation
        ? automation
        : undefined,
      waterfall: async () => undefined,
    };
    const capabilities = new AIContributionHost({
      authorizeTool: request => authorize(
        request.tool.name,
        request.args,
        request.signal as AbortSignal,
      ),
    });
    const runtime = createSdkDomainTools(deps, services, capabilities);
    const tools = await runtime.createForSession(
      {},
      authorize,
      async blocks => blocks as never,
      services,
    );
    return { tools, runtime, create, search, authorize, automation };
  }
  it('keeps required and optional business parameters in SDK schemas', () => {
    const schema = businessParameterSchema({ title: { type: 'string', required: true }, priority: { type: 'string' } });
    expect(Value.Check(schema, { title: 'hello' })).toBe(true);
    expect(Value.Check(schema, {})).toBe(false);
  });
  it('registers the existing business tools and uses repository-created task ids', async () => {
    const { tools, create } = await fixture();
    expect(tools.map(tool => tool.name)).toEqual(expect.arrayContaining([
      'todo_create',
      'todo_update',
      'todo_search',
      'app_currentContext',
      'automation_save',
    ]));
    expect(tools.map(tool => tool.name)).not.toEqual(expect.arrayContaining([
      'drawing_list',
      'drawing_render',
      'drawing_save',
    ]));
    const tool = tools.find(tool => tool.name === 'todo_create')!;
    const result = await tool.execute('call', { title: '测试' }, new AbortController().signal, undefined, {} as never);
    expect(create).toHaveBeenCalledOnce();
    expect(result.details).toMatchObject({ id: 'fixture-task-id', title: '测试' });
  });
  it('omits automation tools when the optional scheduler service is absent', async () => {
    const { tools } = await fixture(true, false);
    expect(tools.map(tool => tool.name)).not.toEqual(expect.arrayContaining([
      'automation_list',
      'automation_save',
      'automation_remove',
    ]));
  });
  it('rejects before reaching any mutating repository operation', async () => {
    const { tools, create } = await fixture(false);
    await expect(tools.find(tool => tool.name === 'todo_create')!.execute('call', { title: '测试' }, new AbortController().signal, undefined, {} as never)).rejects.toThrow('User rejected');
    expect(create).not.toHaveBeenCalled();
  });
  it('removes domain tools from the active registry when their owner is disposed', async () => {
    const { tools, runtime } = await fixture();
    const tool = tools.find(candidate => candidate.name === 'todo_create')!;
    await runtime.dispose();
    await expect(tool.execute('call', { title: '测试' }, new AbortController().signal, undefined, {} as never))
      .rejects.toThrow('is not active');
  });
  it('includes metadata when searching from the AI tool', async () => {
    const { tools, search } = await fixture();
    await tools.find(tool => tool.name === 'todo_search')!.execute('call', { query: 'ACME-42' }, new AbortController().signal, undefined, {} as never);
    expect(search).toHaveBeenCalledWith('ACME-42', 20, { includeMetadata: true });
  });
});
