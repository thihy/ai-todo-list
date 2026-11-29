import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import type {
  AIMcpServerConnection,
  MindMapProposal,
} from '@ai-todo/contracts';
import type { MindMapToolDependencies } from './canvas.js';
import {
  mindMapToolDescriptors,
  readMindMapAppearanceProposal,
  readMindMapEdits,
  readMindMapSuggestions,
} from '../protocol/index.js';

export interface MindMapMcpDependencies extends MindMapToolDependencies {}

const response = (value: unknown, isError = false) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
  ...(isError ? { isError: true } : {}),
});

function proposalFromArguments(args: {
  mode: 'expand' | 'edit' | 'appearance';
  payload: string;
}): MindMapProposal {
  if (args.mode === 'expand') {
    return { kind: 'expand', branches: readMindMapSuggestions(args.payload) };
  }
  if (args.mode === 'edit') {
    return { kind: 'edit', edits: readMindMapEdits(args.payload) };
  }
  return {
    kind: 'appearance',
    appearance: readMindMapAppearanceProposal(args.payload),
  };
}

export async function startMindMapMcpServer(
  dependencies: MindMapMcpDependencies,
): Promise<AIMcpServerConnection> {
  const token = randomBytes(32).toString('hex');
  const expected = Buffer.from(`Bearer ${token}`);
  const calls = new Set<AbortController>();
  const active = new Set<McpServer>();
  let expectedHost = '';

  const createMindMapMcp = (): McpServer => {
    const server = new McpServer({
      name: 'todo-live-mindmap',
      version: '1.0.0',
    });
    const safe = <T>(fn: (signal: AbortSignal) => Promise<T>) => async () => {
      const controller = new AbortController();
      calls.add(controller);
      try {
        return response(await fn(controller.signal));
      } catch (cause) {
        return response({
          ok: false,
          error: cause instanceof Error ? cause.message : String(cause),
        }, true);
      } finally {
        calls.delete(controller);
      }
    };

    server.registerTool(
      mindMapToolDescriptors.getContext.name,
      {
        description: mindMapToolDescriptors.getContext.description,
        inputSchema: {},
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
      },
      safe(signal => dependencies.canvas.read(signal)),
    );

    server.registerTool(
      mindMapToolDescriptors.reviewProposal.name,
      {
        description: mindMapToolDescriptors.reviewProposal.description,
        inputSchema: {
          revision: z.string().min(1),
          mode: z.enum(['expand', 'edit', 'appearance']),
          payload: z.string().min(1),
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      async (args: {
        revision: string;
        mode: 'expand' | 'edit' | 'appearance';
        payload: string;
      }) => {
        const controller = new AbortController();
        calls.add(controller);
        try {
          await dependencies.canvas.review(
            args.revision,
            proposalFromArguments(args),
            controller.signal,
          );
          return response({ status: 'pending_user_review' });
        } catch (cause) {
          return response({
            ok: false,
            error: cause instanceof Error ? cause.message : String(cause),
          }, true);
        } finally {
          calls.delete(controller);
        }
      },
    );
    return server;
  };

  const http = createServer((request, result) => {
    void (async () => {
      const authorization = Buffer.from(request.headers.authorization ?? '');
      if (
        authorization.length !== expected.length ||
        !timingSafeEqual(authorization, expected)
      ) {
        result.writeHead(401).end();
        return;
      }
      if (request.headers.host !== expectedHost || request.headers.origin) {
        result.writeHead(403).end();
        return;
      }
      if (request.url !== '/mcp') {
        result.writeHead(404).end();
        return;
      }
      if (request.method !== 'POST') {
        result.writeHead(405).end();
        return;
      }
      let bytes = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of request) {
        bytes += chunk.length;
        if (bytes > 1_048_576) {
          result.writeHead(413).end();
          return;
        }
        chunks.push(Buffer.from(chunk));
      }
      let body: unknown;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        result.writeHead(400).end();
        return;
      }
      const server = createMindMapMcp();
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      active.add(server);
      result.once('close', () => {
        active.delete(server);
        void server.close().catch(() => undefined);
      });
      await server.connect(transport);
      await transport.handleRequest(request, result, body);
    })().catch(() => {
      if (!result.headersSent) result.writeHead(500);
      result.end();
    });
  });
  http.requestTimeout = 20_000;
  http.headersTimeout = 10_000;
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(0, '127.0.0.1', () => {
      http.off('error', reject);
      resolve();
    });
  });
  const address = http.address();
  if (!address || typeof address === 'string') {
    throw new Error('思维导图 MCP 没有本地端口');
  }
  expectedHost = `127.0.0.1:${address.port}`;
  return {
    url: `http://${expectedHost}/mcp`,
    token,
    async close() {
      for (const controller of calls) controller.abort('MCP server closed');
      calls.clear();
      await Promise.allSettled([...active].map(server => server.close()));
      await new Promise<void>(resolve => {
        http.close(() => resolve());
        http.closeAllConnections();
      });
    },
  };
}
