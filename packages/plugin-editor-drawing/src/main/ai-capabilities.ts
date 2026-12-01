import type {
  AICapabilityPack,
  AIPermissionTier,
  AIToolContribution,
  AIToolExecutionContext,
  AppFocus,
  ImageAttachmentStore,
} from '@ai-todo/contracts';
import type { DrawingStore } from './drawing-store.js';
import type { DrawingCanvasHost } from './canvas-host.js';
import {
  drawingRenderContent,
  renderDrawingForModel,
  type DrawingRenderValue,
} from './render.js';
import { createDrawingMcpContribution } from './ai.js';
import { layoutDrawingGraph } from './graph-layout.js';
import { createDrawingAgentContext } from './agent-context.js';
import { createDrawingSkill, drawingPromptFragment } from './ai-prompt.js';

export interface DrawingAICapabilityDependencies {
  readonly drawings: DrawingStore;
  readonly host: DrawingCanvasHost;
  readonly focus?: () => AppFocus | null;
  readonly skillFilePath?: string;
}

const permissionTier = (name: string): AIPermissionTier => {
  if (name === 'drawing_render' || name === 'drawing_list') return 'auto';
  if (name === 'drawing_draw' || name === 'drawing_setThumb') return 'notify-undo';
  return 'block';
};

const jsonPresentation = {
  presentCall: (args: unknown) => ({ toolName: 'drawing', arguments: args }),
  presentResult: (_args: unknown, result: { isError: boolean; value?: unknown; error?: string }) => (
    result.isError ? { ok: false, error: result.error } : result.value
  ),
};

function contribution(
  name: string,
  description: string,
  parameters: Record<string, unknown>,
  execute: AIToolContribution['execute'],
  renderModelResult?: AIToolContribution['renderModelResult'],
): AIToolContribution {
  return {
    name,
    label: name,
    description,
    parameters,
    permissionTier: permissionTier(name),
    execute,
    ...(renderModelResult ? { renderModelResult } : {}),
  };
}

/**
 * The Excalidraw package owns its legacy domain tools, MCP server, prompt,
 * skill and result presentation. The AI host only consumes the resulting
 * capability pack.
 */
export function createDrawingAICapabilityPack(
  dependencies: DrawingAICapabilityDependencies,
): AICapabilityPack {
  const { drawings, host, focus, skillFilePath } = dependencies;
  const tools: AIToolContribution[] = [
    contribution(
      'drawing_list',
      'List Excalidraw drawings attached to a TODO. Returns metadata (id, title, thumb path, timestamps). Use live drawing tools to inspect and native actions to edit the real canvas. Never fall back to reading or rewriting scene JSON files.',
      {
        description: {
          type: 'string',
          description: '一句中文意图说明；展示在 UI 卡片标题旁（可选；不填则由 summarizeToolCall 从结果/参数结构化字段派生）',
        },
        todoId: {
          type: 'string',
          required: true,
          description: 'TODO id',
        },
      },
      async (args: unknown) => (
        drawings.list((args as { todoId: string }).todoId as never)
      ),
    ),
    contribution(
      'drawing_render',
      'Render the full current drawing as a PNG and return the actual image for visual inspection. Includes content outside the viewport and unsaved canvas edits. Requires an image-capable model.',
      {
        id: {
          type: 'string',
          required: true,
          description: 'Real drawing id from drawing_list or app_currentContext',
        },
      },
      async (args: unknown, context: AIToolExecutionContext) => {
        const attachments = context.services?.get('attachments') as
          | ImageAttachmentStore
          | undefined;
        if (!attachments) throw new Error('图片附件服务不可用。');
        const llm = context.services?.get('llm') as {
          resolveModelInfo(
            provider: string,
            model: string,
            signal: AbortSignal,
          ): Promise<{ inputModalities?: readonly string[] }>;
        } | undefined;
        if (!context.agent?.provider || !context.agent.model || !llm) {
          throw new Error('无法确认当前模型的图片输入能力。');
        }
        const info = await llm.resolveModelInfo(
          context.agent.provider,
          context.agent.model,
          context.signal as AbortSignal,
        );
        if (!info.inputModalities?.includes('image')) {
          throw new Error('当前模型不支持图片输入，请切换支持视觉的模型后查看绘图。');
        }
        return renderDrawingForModel(
          (args as { id: string }).id,
          { drawings, host, attachments },
        );
      },
      (value: unknown) => drawingRenderContent(undefined, value as DrawingRenderValue),
    ),
    contribution(
      'drawing_draw',
      [
        'Draw a diagram (flowchart / architecture / mind map) into an Excalidraw drawing on a task.',
        'For editing an existing live selection or existing nodes, use mcp__drawing__get_context and mcp__drawing__apply_operations instead.',
        'Describe WHAT to draw. Never generate or rewrite full scene JSON as a fallback.',
        'The app computes coordinates, arrows and Excalidraw fields. The canvas opens automatically.',
      ].join(' '),
      {
        description: { type: 'string' },
        layout: {
          type: 'string',
          enum: ['auto', 'grid'],
          description: 'Default auto. Use grid only for explicit row/column placement.',
        },
        direction: {
          type: 'string',
          enum: ['DOWN', 'RIGHT'],
        },
        focus: { type: 'boolean' },
        todoId: { type: 'string', required: true },
        id: { type: 'string' },
        title: { type: 'string' },
        nodes: {
          type: 'array',
          required: true,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              key: { type: 'string' },
              kind: { type: 'string' },
              text: { type: 'string' },
              column: { type: 'number' },
              row: { type: 'number' },
            },
          },
        },
        edges: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              from: { type: 'string' },
              to: { type: 'string' },
              label: { type: 'string' },
            },
          },
        },
      },
      async (args: unknown) => {
        const input = args as {
          todoId: string;
          id?: string;
          title?: string;
          layout?: 'auto' | 'grid';
          direction?: 'DOWN' | 'RIGHT';
          focus?: boolean;
          nodes?: unknown[];
          edges?: unknown[];
        };
        const skeletons = await layoutDrawingGraph({
          layout: input.layout,
          direction: input.direction,
          nodes: (input.nodes ?? []) as never,
          edges: (input.edges ?? []) as never,
        });
        let drawingId = input.id;
        let created = false;
        if (!drawingId) {
          const meta = drawings.save(
            input.todoId as never,
            { elements: [], appState: {} } as never,
            undefined,
            input.title,
          );
          drawingId = meta.id as string;
          created = true;
        }
        const outcome = await host.applyToCanvas({
          todoId: input.todoId,
          drawingId,
          skeletons,
          scrollToContent: input.focus ?? created,
        });
        if (!outcome.ok) {
          throw new Error(`绘制失败：${outcome.error ?? '未知原因'}`);
        }
        return {
          ok: true,
          drawingId,
          created,
          elements: skeletons.length,
        };
      },
    ),
    contribution(
      'drawing_delete',
      'Permanently delete a drawing. Destructive — confirm with the user first.',
      {
        id: { type: 'string', required: true, description: 'Drawing id' },
      },
      async (args: unknown) => {
        drawings.delete((args as { id: string }).id as never);
        return { ok: true };
      },
    ),
    contribution(
      'drawing_setThumb',
      'Set the thumbnail image for a drawing. Not destructive.',
      {
        id: { type: 'string', required: true, description: 'Drawing id' },
        dataUrl: {
          type: 'string',
          required: true,
          description: 'data: URL of the thumbnail image',
        },
      },
      async (args: unknown) => {
        const input = args as { id: string; dataUrl: string };
        drawings.setThumb(input.id as never, input.dataUrl);
        return { ok: true };
      },
    ),
  ];

  return {
    tools,
    prompts: [drawingPromptFragment],
    skills: [createDrawingSkill(skillFilePath)],
    contexts: [
      {
        id: 'editor-drawing-live-context',
        order: 100,
        customType: 'todo-live-drawing',
        createSession() {
          const context = createDrawingAgentContext(
            host,
            id => drawings.get(id)?.todoId,
          );
          return {
            bind(turn) {
              context.bind(turn?.automation ? undefined : host.activeTarget());
            },
            read: () => context.read(),
            dispose: () => context.dispose(),
          };
        },
      },
    ],
    presentations: tools.map(tool => ({
      id: `editor-drawing-${tool.name.replaceAll('_', '-').toLowerCase()}`,
      toolName: tool.name,
      ...jsonPresentation,
    })),
    mcpServers: [
      createDrawingMcpContribution({ drawings, host, ...(focus ? { focus } : {}) }),
    ],
  };
}
