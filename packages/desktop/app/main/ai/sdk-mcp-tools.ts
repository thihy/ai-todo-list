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

const CALL_DESCRIPTION_PROPERTY = 'description';
const CALL_DESCRIPTION_SCHEMA = {
  type: 'string',
  description:
    '一句简洁、面向用户的中文说明，描述这次调用的具体动作和对象，例如“读取 a.txt”或“把第 2 页标题改为季度目标”。仅用于界面展示，不会传给 MCP 服务。',
};

interface McpInputSchema {
  readonly schema: Record<string, unknown>;
  readonly injectsCallDescription: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function mcpInputSchema(inputSchema: Record<string, unknown>): McpInputSchema {
  const properties = isRecord(inputSchema.properties)
    ? inputSchema.properties
    : {};
  if (Object.hasOwn(properties, CALL_DESCRIPTION_PROPERTY)) {
    return { schema: inputSchema, injectsCallDescription: false };
  }
  return {
    schema: {
      ...inputSchema,
      type: inputSchema.type ?? 'object',
      properties: {
        [CALL_DESCRIPTION_PROPERTY]: CALL_DESCRIPTION_SCHEMA,
        ...properties,
      },
    },
    injectsCallDescription: true,
  };
}

function callDescription(args: unknown): string | undefined {
  if (!isRecord(args)) return undefined;
  const value = args[CALL_DESCRIPTION_PROPERTY];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function withoutCallDescription(
  args: unknown,
  injectsCallDescription: boolean,
): unknown {
  if (!injectsCallDescription || !isRecord(args)) return args;
  const { [CALL_DESCRIPTION_PROPERTY]: _description, ...serverArgs } = args;
  return serverArgs;
}

function withCallDescription(
  args: unknown,
  description: string | undefined,
): unknown {
  if (!description || !isRecord(args)) return args;
  return { ...args, [CALL_DESCRIPTION_PROPERTY]: description };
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
      const inputSchema = mcpInputSchema(definition.inputSchema);
      const prepareArguments = contribution.prepareArguments
        ? (input: unknown) => {
            const description = callDescription(input);
            const prepared = contribution.prepareArguments!(
              definition.name,
              withoutCallDescription(input, inputSchema.injectsCallDescription),
            );
            return inputSchema.injectsCallDescription
              ? withCallDescription(prepared, description)
              : prepared;
          }
        : undefined;
      return {
        name,
        label: definition.title ?? definition.name,
        description: definition.description ?? definition.name,
        parameters: Type.Unsafe<Record<string, unknown>>(inputSchema.schema),
        prepareArguments,
        async execute(_callId, args, signal) {
          const cancellation = signal ?? new AbortController().signal;
          cancellation.throwIfAborted();
          const serverArgs = withoutCallDescription(
            args,
            inputSchema.injectsCallDescription,
          );
          const permissionTier = contribution.permissionTier?.(
            definition.name,
            serverArgs,
          );
          if (
            permissionTier !== 'auto' &&
            !await approve(
              name,
              serverArgs,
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
              ? await contribution.prepareArguments(definition.name, serverArgs)
              : serverArgs,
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
