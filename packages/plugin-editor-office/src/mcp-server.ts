import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  PRESENTATION_CAPABILITY_TOPICS,
  getPresentationAutomationCapabilities,
} from '@bitclub.ai/opendesk-office/presentation-automation';
import type { AIMcpServerConnection } from '@ai-todo/contracts';
import { z } from 'zod';
import type {
  OfficeToolCommand,
  OfficeToolExecutor,
} from './ai-bridge.js';
import { powerpointDeckSchema } from './powerpoint-deck.js';

const TOOL_NAMES = {
  inspect: 'office_inspect',
  readDocument: 'word_read_document',
  editDocument: 'word_edit_document',
  readSheet: 'sheet_read_workbook',
  editSheet: 'sheet_edit_workbook',
  save: 'office_save',
  readSlides: 'slides_read_presentation',
  editSlides: 'slides_edit_presentation',
  composeSlides: 'slides_compose_presentation',
  slidesCapabilities: 'slides_get_capabilities',
} as const;

const WRITE_TOOLS = new Set<string>([
  TOOL_NAMES.editDocument,
  TOOL_NAMES.editSheet,
  TOOL_NAMES.editSlides,
  TOOL_NAMES.composeSlides,
  TOOL_NAMES.save,
]);
const READ_TOOLS = new Set<string>([
  TOOL_NAMES.inspect,
  TOOL_NAMES.readDocument,
  TOOL_NAMES.readSheet,
  TOOL_NAMES.readSlides,
  TOOL_NAMES.slidesCapabilities,
]);
const MAX_REQUEST_BYTES = 8 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 75_000;

const response = (value: unknown, isError = false) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
  ...(isError ? { isError: true } : {}),
});

const errorResponse = (cause: unknown) => response({
  ok: false,
  error: cause instanceof Error ? cause.message : String(cause),
}, true);

export function officePermissionTier(toolName: string) {
  return READ_TOOLS.has(toolName) && !WRITE_TOOLS.has(toolName)
    ? 'auto' as const
    : 'notify-undo' as const;
}

export interface OfficeMcpServerOptions {
  readonly executor: OfficeToolExecutor;
  readonly focusedPath: () => string | undefined;
}

export async function startOfficeMcpServer(
  options: OfficeMcpServerOptions,
): Promise<AIMcpServerConnection> {
  const token = randomBytes(32).toString('hex');
  const expected = Buffer.from(`Bearer ${token}`);
  const calls = new Set<AbortController>();
  const active = new Set<McpServer>();
  let expectedHost = '';

  const call = (
    command: OfficeToolCommand,
    input: Record<string, unknown>,
  ) => async (requestSignal?: AbortSignal) => {
    const controller = new AbortController();
    calls.add(controller);
    const signal = requestSignal
      ? AbortSignal.any([controller.signal, requestSignal])
      : controller.signal;
    try {
      return response(await options.executor.execute(
        command,
        input,
        signal,
      ));
    } catch (cause) {
      return errorResponse(cause);
    } finally {
      calls.delete(controller);
    }
  };

  const createOfficeMcp = (): McpServer => {
    const server = new McpServer({
      name: 'todo-live-office',
      version: '1.0.0',
    });

    server.registerTool(
      TOOL_NAMES.inspect,
      {
        title: '检查当前 Office 文档',
        description:
          '返回当前任务中打开的 Word、Excel 或 PPT 文档格式、文件名、会话 ID 和可继续使用的修订版本。操作 Office 文档前先调用此工具。',
        inputSchema: {},
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
      },
      async (_args, extra) => call('inspect', {})(extra.signal),
    );

    server.registerTool(
      TOOL_NAMES.readDocument,
      {
        title: '读取当前 Word 文档',
        description:
          '读取当前可见 Word 文档的完整编辑上下文和块索引。返回值中的 revision 必须原样传给 word_edit_document；用户或助手改变文档后需重新读取。',
        inputSchema: {
          session: z.string().min(1).describe('office_inspect 返回的会话 ID'),
        },
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
      },
      async (args, extra) =>
        call('read_document', args as Record<string, unknown>)(extra.signal),
    );

    server.registerTool(
      TOOL_NAMES.editDocument,
      {
        title: '编辑当前 Word 文档',
        description:
          '使用 GenOffice 当前可见 Word 编辑器的原生命令修改文档。支持 insert_content、replace_blocks、apply_ops 和 insert_picture。块索引是 0 基；operation=apply_ops 时传 ops，replace_blocks 时传 startBlockIndex、endBlockIndex、html。编辑成功后返回新 revision。',
        inputSchema: {
          session: z.string().min(1).describe('office_inspect 返回的会话 ID'),
          revision: z.string().min(1).describe('word_read_document 返回的 revision'),
          operation: z.enum([
            'insert_content',
            'replace_blocks',
            'apply_ops',
            'insert_picture',
          ]),
          html: z.string().max(2_000_000).optional().describe(
            'insert_content 或 replace_blocks 使用的受限 HTML',
          ),
          afterBlockIndex: z.number().int().min(-1).optional(),
          startBlockIndex: z.number().int().min(0).optional(),
          endBlockIndex: z.number().int().min(0).optional(),
          ops: z.array(z.record(z.string(), z.unknown())).min(1).max(1_000).optional(),
          url: z.string().max(4_000).optional().describe('insert_picture 的本地或 data URL'),
          width: z.union([z.number(), z.string()]).optional(),
          height: z.union([z.number(), z.string()]).optional(),
          float: z.record(z.string(), z.unknown()).optional(),
          dryRun: z.boolean().optional(),
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      async (args, extra) =>
        call('edit_document', args as Record<string, unknown>)(extra.signal),
    );

    server.registerTool(
      TOOL_NAMES.readSheet,
      {
        title: '读取当前 Excel 工作簿',
        description:
          '读取当前可见 Excel 工作簿的工作表概览，或用 A1 地址读取指定单元格值和公式。返回值中的 revision 必须原样传给 sheet_edit_workbook；用户或助手改变工作簿后需重新读取。',
        inputSchema: {
          session: z.string().min(1).describe('office_inspect 返回的会话 ID'),
          addresses: z.array(z.string().min(1)).max(500).optional().describe(
            'A1 地址，例如 ["A1","B2:D8"]；省略时返回工作表概览',
          ),
          sheet: z.string().min(1).optional().describe('工作表名称'),
          sheetId: z.string().min(1).optional().describe('GenOffice 会话内工作表 ID'),
        },
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
      },
      async (args, extra) =>
        call('read_sheet', args as Record<string, unknown>)(extra.signal),
    );

    server.registerTool(
      TOOL_NAMES.editSheet,
      {
        title: '编辑当前 Excel 工作簿',
        description:
          '把 GenOffice 工作簿 DSL 操作批次应用到当前可见 Excel 工作簿。工作表名称使用当前标签名；结构操作后的地址按操作后的坐标书写。编辑成功后返回新 revision。',
        inputSchema: {
          session: z.string().min(1).describe('office_inspect 返回的会话 ID'),
          revision: z.string().min(1).describe('sheet_read_workbook 返回的 revision'),
          ops: z.array(z.record(z.string(), z.unknown())).min(1).max(2_000),
          dryRun: z.boolean().optional(),
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      async (args, extra) =>
        call('edit_sheet', args as Record<string, unknown>)(extra.signal),
    );

    server.registerTool(
      TOOL_NAMES.save,
      {
        title: '保存当前 Word 或 Excel 文档',
        description:
          '把当前可见 Word 文档或 Excel 工作簿保存回任务目录中的原文件。PPT 编辑工具会通过 GenOffice 的当前会话事务直接写回原文件。',
        inputSchema: {
          session: z.string().min(1).describe('office_inspect 返回的会话 ID'),
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      async (args, extra) =>
        call('save', args as Record<string, unknown>)(extra.signal),
    );

    server.registerTool(
      TOOL_NAMES.readSlides,
      {
        title: '读取当前 PPT 演示文稿',
        description:
          '通过 GenOffice presentation/v1 只读程序检查当前可见 PPT。读取前会按编辑器自动保存流程落盘未保存内容，并返回后续编辑需要的 revision。',
        inputSchema: {
          session: z.string().min(1).describe('office_inspect 返回的会话 ID'),
        },
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
      },
      async (args, extra) =>
        call('read_slides', args as Record<string, unknown>)(extra.signal),
    );

    server.registerTool(
      TOOL_NAMES.editSlides,
      {
        title: '编辑当前 PPT 演示文稿',
        description:
          '通过 GenOffice presentation/v1 受限程序事务修改当前可见 PPT。复用已有母版时优先使用 deck.layouts() 返回的版式路径，'
          + '并通过 deck.duplicateSlide() 或 deck.addSlide({ layout }) 沿用现有版式。'
          + '必须传入 slides_read_presentation 返回的 revision；程序运行期间若文稿变化，GenOffice 会拒绝覆盖。'
          + '成功后结果已写回当前文件并返回新 revision。',
        inputSchema: {
          session: z.string().min(1).describe('office_inspect 返回的会话 ID'),
          revision: z.string().min(1).describe('slides_read_presentation 返回的 revision'),
          program: z.string().min(1).max(100_000),
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      async (args, extra) =>
        call('edit_slides', args as Record<string, unknown>)(extra.signal),
    );

    server.registerTool(
      TOOL_NAMES.composeSlides,
      {
        title: '按 Office PPT Master 工作流生成原生 PPT',
        description:
          '根据结构化演示文稿计划生成或追加原生、可编辑的 GenOffice 演示文稿。'
          + '这是 PowerPoint 的默认生成入口：先规划一句话结论、页面角色和叙事顺序，'
          + '再按 office_ppt_master 技能中的版式规范填入精简内容。支持封面、章节、观点页、要点、卡片、对比、时间线、'
          + '指标、原生图表、原生表格、引言和结束页，并自动应用 PPT Master 的层级、'
          + '留白、字体角色和主次色规则。必须传入 slides_read_presentation 返回的 revision；'
          + 'mode=replace 会重建当前演示文稿，mode=append 会追加页面。'
          + '当前文档已有母版/版式时，优先沿用现有视觉系统并保留第 1 页作为母版锚点；'
          + '除非用户明确要求，不要用内置主题覆盖已有母版。'
          + '返回值包含 GenOffice 的结构与排版 validation，发现高风险问题时应修正演示文稿计划后重试。',
        inputSchema: {
          session: z.string().min(1).describe('office_inspect 返回的会话 ID'),
          revision: z.string().min(1).describe('slides_read_presentation 返回的 revision'),
          presentation: powerpointDeckSchema,
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      async (args, extra) =>
        call('compose_slides', args as Record<string, unknown>)(extra.signal),
    );

    server.registerTool(
      TOOL_NAMES.slidesCapabilities,
      {
        title: '查询 PPT 自动化能力',
        description:
          '查询 GenOffice presentation/v1 的只读能力、字段、枚举和示例。'
          + '整体生成或重做演示文稿优先使用 slides_compose_presentation；'
          + '只有局部精确修改或结构化版式无法表达的品牌级设计才使用 slides_edit_presentation。',
        inputSchema: {
          topics: z.array(z.enum(PRESENTATION_CAPABILITY_TOPICS)).max(3).optional(),
          detail: z.enum(['summary', 'contract', 'examples']).optional(),
          operation: z.enum(['read', 'add', 'update', 'layout', 'workflow']).optional(),
        },
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
      },
      async args => response(getPresentationAutomationCapabilities(
        args as Parameters<typeof getPresentationAutomationCapabilities>[0],
      )),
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
        if (bytes > MAX_REQUEST_BYTES) {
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
      const server = createOfficeMcp();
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
  http.requestTimeout = REQUEST_TIMEOUT_MS;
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
    throw new Error('Office MCP 没有本地端口');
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
