import { afterEach, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { connectMcpTools } from '../../packages/desktop/app/main/ai/sdk-mcp-tools';
import {
  createDrawingMcpContribution,
  startDrawingMcpServer,
  type DrawingCanvasHost,
  type DrawingMcpService,
  type DrawingStore,
} from '@ai-todo/plugin-editor-drawing/main';
import { validateToolArguments } from '@earendil-works/pi-ai';
import { readFileSync } from 'node:fs';
import {
  DRAWING_APPLY_DESCRIPTION,
  DRAWING_OPERATION_EXAMPLES,
} from '@ai-todo/contracts';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSdkSession } from '../../packages/desktop/app/main/ai/sdk-session';
import type { AgentSession } from '@earendil-works/pi-coding-agent';

let service: DrawingMcpService | undefined;
let client: Client | undefined;
let bridge: Awaited<ReturnType<typeof connectMcpTools>> | undefined;
afterEach(async () => { await bridge?.dispose(); await client?.close(); await service?.close(); bridge = undefined; client = undefined; service = undefined; });

it('prepares arguments in a real Pi loop before generic validation and accepts one corrected retry', async () => {
  const host = await setup();
  bridge = await connectDrawing(host, { get: (id: string) => ({ id, todoId: 'todo' }) });
  const tool = bridge.tools(vi.fn(), () => false).find(value => value.name === 'mcp__drawing__apply_operations')!;
  const invalid = { drawingId: 'drawing', baseRevision: 'live', opId: 'precise', operations: [{ kind: 'add', element: { id: 'label', type: 'text', x: 120, y: '260+3', text: '说明' } }] };
  let requests = 0, returnedError = '';
  const server = createServer(async (request, response) => {
    let body = ''; for await (const chunk of request) body += chunk;
    const payload = JSON.parse(body);
    const n = ++requests;
    if (n === 2) returnedError = payload.messages.at(-1).content;
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const args = n === 1 ? invalid : { ...invalid, operations: [{ kind: 'add', element: { ...invalid.operations[0].element, y: '263' } }] };
    const delta = n < 3 ? { role: 'assistant', tool_calls: [{ index: 0, id: `args-${n}`, type: 'function', function: { name: tool.name, arguments: JSON.stringify(args) } }] } : { role: 'assistant', content: 'DRAWING_OK' };
    response.write(`data: ${JSON.stringify({ id: 'args', model: 'test', choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`);
    response.write(`data: ${JSON.stringify({ id: 'args', model: 'test', choices: [{ index: 0, delta: {}, finish_reason: n < 3 ? 'tool_calls' : 'stop' }] })}\n\n`);
    response.end('data: [DONE]\n\n');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = await mkdtemp(join(tmpdir(), 'drawing-prepare-'));
  let session: AgentSession | undefined;
  try {
    ({ session } = await createSdkSession({ cwd: root, agentDir: join(root, 'agent'), endpoint: { protocol: 'openai', baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, apiKey: 'fixture', model: 'test' }, userAgent: 'TodoList', systemPrompt: 'Drawing test', tools: [tool] }));
    await session.prompt('补充说明');
    expect(returnedError).toContain('operations.0.element.y');
    expect(returnedError).toContain('add 格式');
    expect(returnedError).not.toContain('from, to');
    expect(returnedError).not.toContain('Validation failed');
    expect(host.runEngineCommand).toHaveBeenCalledOnce();
    expect(host.runEngineCommand).toHaveBeenCalledWith('todo', expect.objectContaining({ operations: [expect.objectContaining({ element: expect.objectContaining({ y: 263 }) })] }));
    const calls = session.messages.flatMap(message => message.role === 'assistant' ? message.content.filter(block => block.type === 'toolCall') : []);
    expect(calls[0].arguments).toEqual(invalid);
    expect(calls[1].arguments).toMatchObject({ operations: [{ element: { y: '263' } }] });
    expect(session.getLastAssistantText()).toBe('DRAWING_OK');
  } finally { session?.dispose(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(root, { recursive: true, force: true }); }
});
async function setup() {
  const host = {
    activeDrawingId: () => 'drawing', isLive: () => true,
    activateDrawing: vi.fn().mockResolvedValue({ ok: true, context: { revision: 'activated', selectedElementIds: [] } }),
    readContext: vi.fn().mockResolvedValue({ ok: true, context: { drawingId: 'drawing', revision: 'live', selectedElementIds: ['a'], viewport: { scrollX: 1, scrollY: 2, zoom: 1 }, elements: [{ id: 'a', type: 'rectangle', x: 4, y: 5, text: '未保存', boundElements: [{ id: 'label', type: 'text' }] }, { id: 'label', type: 'text', containerId: 'a', text: '选区文字' }] } }),
    runEngineCommand: vi.fn().mockResolvedValue({ drawingId: 'drawing', opId: 'once', state: 'completed', ok: true, durable: true }),
    exportDrawing: vi.fn().mockResolvedValue({ ok: true, width: 1, height: 1, dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=' }),
  };
  service = await startDrawingMcpServer({ host: host as unknown as DrawingCanvasHost, drawings: { get: (id: string) => id === 'drawing' ? { id, todoId: 'todo', title: '测试绘图' } : null, list: () => [{ id: 'drawing', todoId: 'todo', title: '测试绘图' }], saveRender: () => '/tmp/drawing.png' } as unknown as DrawingStore });
  return host;
}

it('uses actual SDK HTTP initialize/list/call and enforces bearer and browser-origin boundaries', async () => {
  const host = await setup();
  expect((await fetch(service!.url, { method: 'POST', body: '{}' })).status).toBe(401);
  expect((await fetch(service!.url, { method: 'POST', headers: { Authorization: `Bearer ${service!.token}`, Origin: 'https://foreign.invalid' }, body: '{}' })).status).toBe(403);
  client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(service!.url), { requestInit: { headers: { Authorization: `Bearer ${service!.token}` } } }));
  const tools = await client.listTools();
  expect(tools.tools.map(tool => tool.name)).toEqual(['get_current', 'list_drawings', 'activate', 'get_actions', 'execute_action', 'get_context', 'read_elements', 'apply_operations', 'get_operation', 'restore_checkpoint', 'render_snapshot']);
  const current = await client.callTool({ name: 'get_current', arguments: {} });
  expect(JSON.parse((current.content as any)[0].text)).toMatchObject({ drawingId: 'drawing', todoId: 'todo', live: true });
  const listed = await client.callTool({ name: 'list_drawings', arguments: {} });
  expect(JSON.parse((listed.content as any)[0].text).drawings).toEqual([expect.objectContaining({ drawingId: 'drawing', live: true })]);
  const activated = await client.callTool({ name: 'activate', arguments: { drawingId: 'drawing' } });
  expect(JSON.parse((activated.content as any)[0].text)).toMatchObject({ drawingId: 'drawing', revision: 'activated' });
  expect(host.activateDrawing).toHaveBeenCalledWith('todo', 'drawing');
  const live = await client.callTool({ name: 'get_context', arguments: { drawingId: 'drawing' } });
  expect(JSON.parse((live.content as any)[0].text)).toMatchObject({ revision: 'live', selectedElementIds: ['a'] });
  const read = await client.callTool({ name: 'read_elements', arguments: { drawingId: 'drawing' } });
  expect(JSON.parse((read.content as any)[0].text).elements).toHaveLength(2);
  const invalid = await client.callTool({ name: 'apply_operations', arguments: { drawingId: 'drawing', opId: 'once', baseRevision: 'live', operations: [{ kind: 'update', id: 'a', changes: { version: 5 } }] } });
  expect(invalid.isError).toBe(true); expect(host.runEngineCommand).not.toHaveBeenCalled();
  const snapshot = await client.callTool({ name: 'render_snapshot', arguments: { drawingId: 'drawing' } });
  expect(snapshot.content).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'image', mimeType: 'image/png' })]));
  expect((snapshot.content as any)[0].text).toContain('/tmp/drawing.png');
});

it('executes trusted canvas tools without approvals and preserves validation, conflicts and image capability', async () => {
  const host = await setup();
  bridge = await connectDrawing(host, { get: (id: string) => ({ id, todoId: 'todo' }), saveRender: () => '/tmp/drawing.png' });
  const approve = vi.fn().mockResolvedValue(true);
  let vision = true;
  const tools = bridge.tools(approve, () => vision);
  const execute = (name: string, args: Record<string, unknown>) => tools.find(tool => tool.name === `mcp__drawing__${name}`)!.execute('call', args, new AbortController().signal, undefined, {} as never);
  expect(tools.map(tool => tool.name)).toContain('mcp__drawing__apply_operations');
  const live = await execute('get_context', { drawingId: 'drawing' });
  expect(JSON.parse((live.content[0] as { text: string }).text)).toMatchObject({ revision: 'live' });
  await execute('apply_operations', { drawingId: 'drawing', opId: 'once', baseRevision: 'live', operations: [{ kind: 'update', id: 'a', changes: { text: '新文案' } }] });
  expect(host.runEngineCommand).toHaveBeenCalledWith('todo', expect.objectContaining({ kind: 'apply', operations: [{ kind: 'update', id: 'a', changes: { text: '新文案' } }] }));
  const snapshot = await execute('render_snapshot', { drawingId: 'drawing' });
  expect(snapshot.content).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'image', mimeType: 'image/png' })]));
  expect(JSON.stringify(snapshot.content)).toContain('/tmp/drawing.png');
  vision = false;
  const textOnly = await execute('render_snapshot', { drawingId: 'drawing' });
  expect(textOnly.content.some(block => block.type === 'image')).toBe(false);
  expect(JSON.stringify(textOnly.content)).toContain('不支持图片');
  expect(JSON.stringify(textOnly.content)).toContain('/tmp/drawing.png');
  host.runEngineCommand.mockResolvedValueOnce({ drawingId: 'drawing', opId: 'conflict', state: 'completed', ok: false, code: 'conflict', error: '画布已变化' });
  const rejected = await execute('apply_operations', { drawingId: 'drawing', opId: 'conflict', baseRevision: 'live', operations: [{ kind: 'update', id: 'a', changes: { text: '拒绝' } }] }).catch(error => error as Error);
  expect(rejected).toBeInstanceOf(Error);
  expect(JSON.parse((rejected as Error).message)).toMatchObject({ ok: false, code: 'conflict' });
  approve.mockResolvedValue(false); host.runEngineCommand.mockClear();
  await execute('apply_operations', { drawingId: 'drawing', opId: 'safe', baseRevision: 'live', operations: [{ kind: 'update', id: 'a', changes: { text: '安全编辑' } }] });
  expect(approve).not.toHaveBeenCalled();
  expect(host.runEngineCommand).toHaveBeenCalledOnce();
  host.runEngineCommand.mockClear();
  await expect(execute('apply_operations', {})).rejects.toThrow();
  expect(host.runEngineCommand).not.toHaveBeenCalled();
  await execute('apply_operations', { drawingId: 'drawing', opId: 'quoted-coordinate', baseRevision: 'live', operations: [{ kind: 'add', element: { id: 'label', type: 'text', x: '120', y: '262.92', text: '说明' } }] });
  expect(host.runEngineCommand).toHaveBeenLastCalledWith('todo', expect.objectContaining({ operations: [{ kind: 'add', element: { id: 'label', type: 'text', x: 120, y: 262.92, text: '说明' } }] }));
  host.runEngineCommand.mockClear();
  await expect(execute('apply_operations', { drawingId: 'drawing', opId: 'expression', baseRevision: 'live', operations: [{ kind: 'add', element: { id: 'label', type: 'text', x: 120, y: '260+3', text: '说明' } }] })).rejects.toThrow('operations.0.element.y');
  expect(host.runEngineCommand).not.toHaveBeenCalled();
  approve.mockResolvedValue(true);
  await expect(execute('apply_operations', { drawingId: 'drawing', opId: 'bad', baseRevision: 'live', operations: [{ kind: 'update', id: 'a', changes: { version: 5 } }] })).rejects.toThrow();
  expect(host.runEngineCommand).not.toHaveBeenCalled();
});

it('enforces a contributing MCP server permission tier before calling the server', async () => {
  const host = await setup();
  const contribution = createDrawingMcpContribution({
    host: host as unknown as DrawingCanvasHost,
    drawings: {
      get: () => ({ id: 'drawing', todoId: 'todo', title: '受保护绘图' }),
    } as unknown as DrawingStore,
  });
  bridge = await connectMcpTools({
    ...contribution,
    permissionTier: () => 'block',
  });
  const approve = vi.fn().mockResolvedValue(false);
  const tool = bridge.tools(approve, () => true)
    .find(value => value.name === 'mcp__drawing__get_current')!;

  await expect(tool.execute(
    'call',
    {},
    new AbortController().signal,
    undefined,
    {} as never,
  )).rejects.toThrow('User rejected tool execution');
  expect(approve).toHaveBeenCalledWith(
    'mcp__drawing__get_current',
    {},
    expect.any(AbortSignal),
    'block',
  );
});

it('advertises one schema across MCP, Pi and generated references and normalizes decimals at every boundary', async () => {
  const host = await setup();
  client = new Client({ name: 'schema-test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(service!.url), { requestInit: { headers: { Authorization: `Bearer ${service!.token}` } } }));
  const definition = (await client.listTools()).tools.find(tool => tool.name === 'apply_operations')!;
  bridge = await connectDrawing(host, { get: (id: string) => ({ id, todoId: 'todo' }) });
  const tool = bridge.tools(vi.fn().mockResolvedValue(false), () => true).find(tool => tool.name === 'mcp__drawing__apply_operations')!;
  const advertisedSchema = JSON.parse(JSON.stringify(tool.parameters));
  expect(advertisedSchema.properties.description).toMatchObject({
    type: 'string',
    description: expect.stringContaining('仅用于界面展示'),
  });
  const { description: _description, ...serverProperties } = advertisedSchema.properties;
  expect({ ...advertisedSchema, properties: serverProperties }).toEqual(definition.inputSchema);
  expect(definition.inputSchema).toEqual(JSON.parse(readFileSync('packages/plugin-editor-drawing/resources/skills/drawing-mcp/references/operations.schema.json', 'utf8')));
  expect(tool.description).toBe(DRAWING_APPLY_DESCRIPTION);
  expect(definition.description).toBe(DRAWING_APPLY_DESCRIPTION);
  expect(definition.description).toContain('"y":262.92');
  expect(JSON.stringify(definition.inputSchema)).toContain('JSON number');
  for (const y of ['260+3', '263px', '', '1e9999', '1000001']) {
    const result = await client.callTool({ name: 'apply_operations', arguments: { drawingId: 'drawing', opId: 'invalid', baseRevision: 'live', operations: [{ kind: 'add', element: { id: 'label', type: 'text', x: 120, y, text: '说明' } }] } });
    expect(result.isError).toBe(true);
  }
  expect(host.runEngineCommand).not.toHaveBeenCalled();
  const unknownRoot = await client.callTool({ name: 'apply_operations', arguments: { drawingId: 'drawing', opId: 'unknown', baseRevision: 'live', unexpected: true, operations: [DRAWING_OPERATION_EXAMPLES.delete] } });
  expect(unknownRoot.isError).toBe(true);
  expect(host.runEngineCommand).not.toHaveBeenCalled();
  for (const y of [262.92, '262.92', '263']) {
    const args = { drawingId: 'drawing', opId: 'decimal', baseRevision: 'live', operations: [{ kind: 'add', element: { id: 'label', type: 'text', x: 120, y, text: '说明' } }] };
    const direct = await client.callTool({ name: 'apply_operations', arguments: args });
    expect(direct.isError).not.toBe(true);
    const checked = validateToolArguments(tool, { type: 'toolCall', id: 'call', name: tool.name, arguments: args });
    await tool.execute('call', checked, new AbortController().signal, undefined, {} as never);
    expect(host.runEngineCommand).toHaveBeenLastCalledWith('todo', expect.objectContaining({ operations: [expect.objectContaining({ element: expect.objectContaining({ y: Number(y) }) })] }));
  }
  for (const example of Object.values(DRAWING_OPERATION_EXAMPLES)) {
    const args = { drawingId: 'drawing', opId: `example-${example.kind}`, baseRevision: 'live', operations: [example], description: `执行 ${example.kind}` };
    const checked = validateToolArguments(tool, { type: 'toolCall', id: 'example', name: tool.name, arguments: args });
    await tool.execute('example', checked, new AbortController().signal, undefined, {} as never);
    expect(host.runEngineCommand).toHaveBeenLastCalledWith('todo', expect.not.objectContaining({
      description: expect.anything(),
    }));
  }
});

function connectDrawing(
  host: unknown,
  drawings: Partial<DrawingStore>,
) {
  return connectMcpTools(createDrawingMcpContribution({
    host: host as DrawingCanvasHost,
    drawings: drawings as DrawingStore,
  }));
}
