import { afterEach, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  officePermissionTier,
  startOfficeMcpServer,
} from '../../packages/plugin-editor-office/src/mcp-server';
import type {
  OfficeToolCommand,
  OfficeToolExecutor,
} from '../../packages/plugin-editor-office/src/ai-bridge';

let closeServer: (() => Promise<void>) | undefined;
let closeClient: (() => Promise<void>) | undefined;

afterEach(async () => {
  await closeClient?.();
  await closeServer?.();
  closeClient = undefined;
  closeServer = undefined;
});

function executor(): OfficeToolExecutor & {
  execute: ReturnType<typeof vi.fn>;
} {
  return {
    execute: vi.fn(async (
      command: OfficeToolCommand,
      input: Record<string, unknown>,
    ) => {
      if (command === 'inspect') {
        return {
          session: 'office-session',
          format: 'word',
          fileName: '方案.docx',
          revision: null,
        };
      }
      if (command === 'read_document') {
        return {
          revision: 'revision-1',
          content: { input, blocks: [{ index: 0, text: '旧标题' }] },
        };
      }
      if (command === 'edit_document') {
        return { result: { summary: '已替换 1 个段落' }, revision: 'revision-2' };
      }
      if (command === 'compose_slides') {
        return {
          revision: 'slides-revision-2',
          composition: {
            mode: 'replace',
            slideCount: 1,
            layouts: ['cover'],
          },
        };
      }
      throw new Error(`unexpected command: ${command}`);
    }),
  } as OfficeToolExecutor & { execute: ReturnType<typeof vi.fn> };
}

it('serves the Office tools over authenticated local MCP and preserves session arguments', async () => {
  const officeExecutor = executor();
  const service = await startOfficeMcpServer({
    executor: officeExecutor,
    focusedPath: () => 'D:/tasks/01/方案.docx',
  });
  closeServer = () => service.close();

  expect((await fetch(service.url, {
    method: 'POST',
    body: '{}',
  })).status).toBe(401);

  const client = new Client({ name: 'office-test', version: '1' });
  closeClient = () => client.close();
  await client.connect(new StreamableHTTPClientTransport(new URL(service.url), {
    requestInit: {
      headers: { Authorization: `Bearer ${service.token}` },
    },
  }));

  const tools = await client.listTools();
  expect(tools.tools.map(tool => tool.name)).toEqual([
    'office_inspect',
    'word_read_document',
    'word_edit_document',
    'sheet_read_workbook',
    'sheet_edit_workbook',
    'office_save',
    'slides_read_presentation',
    'slides_edit_presentation',
    'slides_compose_presentation',
    'slides_get_capabilities',
  ]);
  expect(tools.tools.find(tool => tool.name === 'slides_compose_presentation')?.description)
    .toContain('优先沿用现有视觉系统');
  expect(tools.tools.find(tool => tool.name === 'slides_edit_presentation')?.description)
    .toContain('deck.layouts()');

  const read = await client.callTool({
    name: 'word_read_document',
    arguments: { session: 'office-session' },
  });
  expect(read.isError).not.toBe(true);
  expect(JSON.parse((read.content as Array<{ text: string }>)[0].text))
    .toMatchObject({
      revision: 'revision-1',
      content: {
        input: { session: 'office-session' },
      },
    });

  const edit = await client.callTool({
    name: 'word_edit_document',
    arguments: {
      session: 'office-session',
      revision: 'revision-1',
      operation: 'replace_blocks',
      startBlockIndex: 0,
      endBlockIndex: 0,
      html: '<p>新标题</p>',
    },
  });
  expect(edit.isError).not.toBe(true);
  expect(JSON.parse((edit.content as Array<{ text: string }>)[0].text))
    .toEqual({
      result: { summary: '已替换 1 个段落' },
      revision: 'revision-2',
    });

  const composed = await client.callTool({
    name: 'slides_compose_presentation',
    arguments: {
      session: 'office-session',
      revision: 'slides-revision-1',
      presentation: {
        mode: 'replace',
        theme: { preset: 'executive' },
        slides: [{
          layout: 'cover',
          title: 'AI 演示文稿',
          subtitle: '从清晰结论开始',
        }],
      },
    },
  });
  expect(composed.isError).not.toBe(true);
  expect(JSON.parse((composed.content as Array<{ text: string }>)[0].text))
    .toMatchObject({
      revision: 'slides-revision-2',
      composition: {
        mode: 'replace',
        slideCount: 1,
        layouts: ['cover'],
      },
    });
  expect(officeExecutor.execute).toHaveBeenLastCalledWith(
    'compose_slides',
    expect.objectContaining({
      session: 'office-session',
      revision: 'slides-revision-1',
      presentation: expect.objectContaining({
        mode: 'replace',
        slides: [expect.objectContaining({ layout: 'cover' })],
      }),
    }),
    expect.any(AbortSignal),
  );

  const capabilities = await client.callTool({
    name: 'slides_get_capabilities',
    arguments: {
      topics: ['inspection'],
      detail: 'examples',
      operation: 'read',
    },
  });
  expect(capabilities.isError).not.toBe(true);
  expect((capabilities.content as Array<{ text: string }>)[0].text)
    .toContain('presentation/v1');
});

it('maps Office reads to auto and writes to notify-undo approval tiers', () => {
  expect(officePermissionTier('office_inspect')).toBe('auto');
  expect(officePermissionTier('word_read_document')).toBe('auto');
  expect(officePermissionTier('slides_get_capabilities')).toBe('auto');
  expect(officePermissionTier('slides_compose_presentation')).toBe('notify-undo');
  expect(officePermissionTier('word_edit_document')).toBe('notify-undo');
  expect(officePermissionTier('sheet_edit_workbook')).toBe('notify-undo');
  expect(officePermissionTier('slides_edit_presentation')).toBe('notify-undo');
  expect(officePermissionTier('office_save')).toBe('notify-undo');
});

it('returns MCP errors instead of fabricated success', async () => {
  const service = await startOfficeMcpServer({
    executor: {
      execute: async () => {
        throw new Error('请先打开要操作的 Office 文档');
      },
    },
    focusedPath: () => undefined,
  });
  closeServer = () => service.close();
  const client = new Client({ name: 'office-error-test', version: '1' });
  closeClient = () => client.close();
  await client.connect(new StreamableHTTPClientTransport(new URL(service.url), {
    requestInit: {
      headers: { Authorization: `Bearer ${service.token}` },
    },
  }));

  const inspected = await client.callTool({
    name: 'office_inspect',
    arguments: {},
  });
  expect(inspected.isError).toBe(true);
  expect((inspected.content as Array<{ text: string }>)[0].text)
    .toContain('请先打开要操作的 Office 文档');
});
