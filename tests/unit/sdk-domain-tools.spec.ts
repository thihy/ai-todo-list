import { describe, it, expect, vi } from 'vitest';
import { Value } from 'typebox/value';
import { createSdkDomainTools, businessParameterSchema } from '../../src/main/ai/sdk-domain-tools';
import type { DomainToolDeps } from '../../src/main/ai/domain-types';

describe('SDK business tools', () => {
  function fixture(allowed = true) {
    let row: unknown;
    const create = vi.fn((args: unknown) => { row = { id: 'fixture-task-id', ...args as object }; return row; });
    const search = vi.fn(() => []);
    const authorize = vi.fn(async () => allowed);
    const deps = { repo: { create, search, get: () => row }, settings: {}, conversations: {}, drawings: {}, md: { writeBody: vi.fn() }, db: {}, attachmentsDir: '' } as unknown as DomainToolDeps;
    const tools = createSdkDomainTools(deps, { get: () => undefined, waterfall: async () => undefined }, { agent: { id: 'fixture-conversation', options: {}, session: { requestHeader: () => undefined } } }, authorize, async blocks => blocks as never);
    return { tools, create, search, authorize };
  }
  it('keeps required and optional business parameters in SDK schemas', () => {
    const schema = businessParameterSchema({ title: { type: 'string', required: true }, priority: { type: 'string' } });
    expect(Value.Check(schema, { title: 'hello' })).toBe(true);
    expect(Value.Check(schema, {})).toBe(false);
  });
  it('registers the existing business tools and uses repository-created task ids', async () => {
    const { tools, create } = fixture();
    expect(tools.map(tool => tool.name)).toEqual(expect.arrayContaining(['todo_create', 'todo_update', 'todo_search', 'drawing_list', 'drawing_render', 'app_currentContext', 'automation_save']));
    expect(tools.map(tool => tool.name)).not.toEqual(expect.arrayContaining(['drawing_save']));
    const tool = tools.find(tool => tool.name === 'todo_create')!;
    const result = await tool.execute('call', { title: '测试' }, new AbortController().signal, undefined, {} as never);
    expect(create).toHaveBeenCalledOnce();
    expect(result.details).toMatchObject({ id: 'fixture-task-id', title: '测试' });
  });
  it('rejects before reaching any mutating repository operation', async () => {
    const { tools, create } = fixture(false);
    await expect(tools.find(tool => tool.name === 'todo_create')!.execute('call', { title: '测试' }, new AbortController().signal, undefined, {} as never)).rejects.toThrow('User rejected');
    expect(create).not.toHaveBeenCalled();
  });
  it('includes metadata when searching from the AI tool', async () => {
    const { tools, search } = fixture();
    await tools.find(tool => tool.name === 'todo_search')!.execute('call', { query: 'ACME-42' }, new AbortController().signal, undefined, {} as never);
    expect(search).toHaveBeenCalledWith('ACME-42', 20, { includeMetadata: true });
  });
});
