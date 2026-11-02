import { afterEach, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { connectDrawingTools } from '../../src/main/ai/sdk-drawing-tools';
import { startDrawingMcpServer, type DrawingMcpService } from '../../src/main/drawing/mcp-server';
import type { DrawingStore } from '../../src/main/files/drawings';
import type { DrawingCanvasHost } from '../../src/main/drawing/canvas-host';

let service: DrawingMcpService | undefined; let client: Client | undefined; let bridge: Awaited<ReturnType<typeof connectDrawingTools>> | undefined;
afterEach(async () => { await bridge?.dispose(); await client?.close(); await service?.close(); bridge = undefined; client = undefined; service = undefined; });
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

it('discovers real MCP tools through Pi and preserves errors, approvals and image capability', async () => {
  const host = await setup();
  bridge = await connectDrawingTools({ host: host as unknown as DrawingCanvasHost, drawings: { get: (id: string) => ({ id, todoId: 'todo' }), saveRender: () => '/tmp/drawing.png' } as unknown as DrawingStore });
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
  await expect(execute('apply_operations', {})).rejects.toThrow('rejected');
  expect(host.runEngineCommand).not.toHaveBeenCalled();
  approve.mockResolvedValue(true);
  await expect(execute('apply_operations', { drawingId: 'drawing', opId: 'bad', baseRevision: 'live', operations: [{ kind: 'update', id: 'a', changes: { version: 5 } }] })).rejects.toThrow();
  expect(host.runEngineCommand).not.toHaveBeenCalled();
});
