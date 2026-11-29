import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { Type } from '@earendil-works/pi-ai';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import type {
  AIMcpServerContribution,
  AIPermissionTier,
} from '@ai-todo/contracts';

interface PreparedMcpArguments {
  readonly arguments: unknown;
  readonly converted?: readonly string[];
}

function preparedArguments(value: unknown): PreparedMcpArguments {
  if (
    value &&
    typeof value === 'object' &&
    Object.hasOwn(value, 'arguments')
  ) {
    return value as PreparedMcpArguments;
  }
  return { arguments: value };
}

function defaultPrefix(contribution: AIMcpServerContribution): string {
  if (contribution.toolPrefix !== undefined) return contribution.toolPrefix;
  return `mcp__${contribution.id.replace(/[^a-z0-9]+/g, '_')}__`;
}

/**
 * Adapts any standard MCP contribution to Pi. Product-specific schemas,
 * argument normalization, and server ownership remain in the contributing
 * package.
 */
export async function connectMcpTools(
  contribution: AIMcpServerContribution,
) {
  const server = await contribution.start();
  const client = new Client({ name: 'todo-pi-agent', version: '1.0.0' });
  try {
    await client.connect(new StreamableHTTPClientTransport(
      new URL(server.url),
      {
        requestInit: {
          headers: server.token
            ? { Authorization: `Bearer ${server.token}` }
            : {},
        },
      },
    ));
    const definitions = (await client.listTools()).tools;
    const prefix = defaultPrefix(contribution);

    const tools = (
      approve: (
        name: string,
        args: unknown,
        signal: AbortSignal,
        permissionTier?: AIPermissionTier,
      ) => Promise<boolean>,
      canReadImages: () => boolean,
    ): ToolDefinition[] => definitions.map(definition => {
      const name = `${prefix}${definition.name}`;
      return {
        name,
        label: definition.title ?? definition.name,
        description: definition.description ?? definition.name,
        parameters: Type.Unsafe<Record<string, unknown>>(definition.inputSchema),
        prepareArguments: contribution.prepareArguments
          ? (input: unknown) => (
              contribution.prepareArguments!(definition.name, input)
            )
          : undefined,
        async execute(_callId, args, signal) {
          const cancellation = signal ?? new AbortController().signal;
          cancellation.throwIfAborted();
          const permissionTier = contribution.permissionTier?.(
            definition.name,
            args,
          );
          if (
            permissionTier !== 'auto' &&
            !await approve(
              name,
              args,
              cancellation,
              permissionTier,
            )
          ) {
            throw new Error('User rejected tool execution');
          }
          if (!args || typeof args !== 'object' || Array.isArray(args)) {
            throw new Error(`Invalid ${contribution.name} tool arguments`);
          }
          const prepared = preparedArguments(
            contribution.prepareArguments
              ? await contribution.prepareArguments(definition.name, args)
              : args,
          );
          const result = CallToolResultSchema.parse(await client.callTool(
            {
              name: definition.name,
              arguments: prepared.arguments as Record<string, unknown>,
            },
            undefined,
            {
              signal: cancellation,
              timeout: contribution.timeoutMs ?? 20_000,
            },
          ));
          if (result.isError) {
            throw new Error(
              result.content
                .filter(block => block.type === 'text')
                .map(block => block.text)
                .join('\n') || `${contribution.name} MCP tool failed`,
            );
          }
          const content: Array<
            | { type: 'text'; text: string }
            | { type: 'image'; data: string; mimeType: string }
          > = [];
          if (prepared.converted?.length) {
            content.push({
              type: 'text',
              text: `参数兼容处理：${prepared.converted.join('、')} 已规范化并通过严格校验。后续请直接使用协议声明的类型。`,
            });
          }
          for (const block of result.content) {
            if (block.type === 'text') {
              content.push({ type: 'text', text: block.text });
            } else if (block.type === 'image') {
              if (!canReadImages()) {
                content.push({
                  type: 'text',
                  text: '当前模型不支持图片输入，图片未发送；请使用结构化工具读取实际状态，不能声称已看过图片。',
                });
                continue;
              }
              content.push({
                type: 'image',
                data: block.data,
                mimeType: block.mimeType,
              });
            }
          }
          return { content, details: result };
        },
      } as ToolDefinition;
    });

    return {
      tools,
      async dispose() {
        try {
          await client.close();
        } finally {
          await server.close();
        }
      },
    };
  } catch (error) {
    await client.close().catch(() => undefined);
    await server.close();
    throw error;
  }
}
