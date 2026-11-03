import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { Type } from '@earendil-works/pi-ai';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { startDrawingMcpServer, type DrawingMcpDependencies } from '../drawing/mcp-server';
import { INTERNAL_DRAWING_TOOLS } from '../../shared/permission-tiers';
import { parseDrawingApplyArguments } from './drawing-arguments';

/** Keep the existing authenticated MCP server and expose its tools through Pi. */
export async function connectDrawingTools(deps: DrawingMcpDependencies) {
  const server = await startDrawingMcpServer(deps);
  const client = new Client({ name: 'todo-pi-agent', version: '1.0.0' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(server.url), {
      requestInit: { headers: { Authorization: `Bearer ${server.token}` } },
    }));
    const definitions = (await client.listTools()).tools;
    return {
      tools(approve: (name: string, args: unknown, signal: AbortSignal) => Promise<boolean>, canReadImages: () => boolean): ToolDefinition[] {
        return definitions.map(definition => {
          const name = `mcp__drawing__${definition.name}`;
          return {
            name, label: definition.title ?? definition.name,
            description: definition.description ?? definition.name,
            parameters: Type.Unsafe<Record<string, unknown>>(definition.inputSchema),
            // Pi calls this before its generic JSON-Schema validator. Keep
            // discriminated errors focused and normalization identical to MCP.
            prepareArguments: definition.name === 'apply_operations'
              ? input => parseDrawingApplyArguments(input).arguments : undefined,
            async execute(_callId, args, signal) {
              const cancellation = signal ?? new AbortController().signal;
              cancellation.throwIfAborted();
              if (!INTERNAL_DRAWING_TOOLS.has(name) && !await approve(name, args, cancellation)) throw Error('User rejected tool execution');
              if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('Invalid drawing tool arguments');
              const parsed = definition.name === 'apply_operations' ? parseDrawingApplyArguments(args) : { arguments: args as Record<string, unknown>, converted: [] };
              const result = CallToolResultSchema.parse(await client.callTool({ name: definition.name, arguments: parsed.arguments }, undefined, { signal: cancellation, timeout: 20000 }));
              if (result.isError) throw Error(result.content.filter(block => block.type === 'text').map(block => block.text).join('\n') || 'Drawing MCP tool failed');
              const content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }> = [];
              if (parsed.converted.length) content.push({ type: 'text', text: `参数兼容处理：${parsed.converted.join('、')} 的纯数字字符串已规范为数值，并通过严格校验。后续请直接传 JSON number。` });
              for (const block of result.content) {
                if (block.type === 'text') content.push({ type: 'text', text: block.text });
                else if (block.type === 'image') {
                  if (!canReadImages()) {
                    content.push({ type: 'text', text: '当前模型不支持图片输入，图片未发送；请使用实时元素检查，不能声称已看过图片。' });
                    continue;
                  }
                  content.push({ type: 'image', data: block.data, mimeType: block.mimeType });
                }
              }
              return { content, details: result };
            },
          };
        });
      },
      async dispose() { try { await client.close(); } finally { await server.close(); } },
    };
  } catch (error) {
    await client.close().catch(() => {}); await server.close(); throw error;
  }
}
