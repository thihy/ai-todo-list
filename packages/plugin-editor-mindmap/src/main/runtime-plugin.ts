import {
  APP_SERVICE_KEYS,
  type AppFocus,
  type AppIpcService,
  type MindMapSuggestionRequest,
} from '@ai-todo/contracts';
import {
  createAvailabilityGatePlugin,
  type Context,
  type Plugin,
} from '@ai-todo/kernel';
import {
  createMindMapAICapabilityPack,
  type MindMapAICapabilityDependencies,
} from './ai-capabilities.js';
import { suggestMindMapBranches } from './assistant.js';
import { MindMapCanvasRuntime } from './canvas.js';
import { mindMapDocumentFileType } from './document-file-type.js';
import { mindMapImportConverter } from './import.js';
import { mindMapVersionCodec } from './version-codec.js';

export interface MindMapPluginAvailability {
  available(id: string): boolean;
  subscribe(listener: () => void): () => void;
}

export interface MindMapRuntimePluginOptions {
  readonly availability: MindMapPluginAvailability;
  readonly focus: () => AppFocus | null;
  readonly onError?: (error: Error) => void;
}

const MIND_MAP_SERVICES = [
  APP_SERVICE_KEYS.ipc,
  APP_SERVICE_KEYS.aiTools,
  APP_SERVICE_KEYS.aiCompletion,
  APP_SERVICE_KEYS.documentImporters,
  APP_SERVICE_KEYS.documentEditors,
] as const;

function createInstalledMindMapPlugin(
  options: MindMapRuntimePluginOptions,
): Plugin<unknown> {
  return {
    name: 'editor-mindmap-installed',
    inject: MIND_MAP_SERVICES,
    apply(ctx: Context) {
      const ipc: AppIpcService | undefined = ctx.get(APP_SERVICE_KEYS.ipc);
      const capabilities = ctx.get(APP_SERVICE_KEYS.aiTools);
      const completion = ctx.get(APP_SERVICE_KEYS.aiCompletion);
      const importers = ctx.get(APP_SERVICE_KEYS.documentImporters);
      const editors = ctx.get(APP_SERVICE_KEYS.documentEditors);
      if (!ipc) throw new Error('app.ipc is unavailable');
      if (!capabilities) throw new Error('ai.tools is unavailable');
      if (!completion) throw new Error('ai.completion is unavailable');
      if (!importers) throw new Error('documents.importers is unavailable');
      if (!editors) throw new Error('documents.editors is unavailable');

      const canvas = new MindMapCanvasRuntime({
        ipc,
        focus: options.focus,
      });
      const dependencies: MindMapAICapabilityDependencies = {
        focus: options.focus,
        canvas,
      };
      const pack = createMindMapAICapabilityPack(dependencies);

      ctx.effect(
        () => editors.register({
          id: 'mindmap',
          kinds: ['mindmap'],
          fileTypes: [mindMapDocumentFileType],
          versionCodec: mindMapVersionCodec,
          importFormats: [
            {
              id: 'mindmap-native',
              label: '思维导图',
              extensions: ['.mindmap'],
              icon: 'mindmap',
              mode: 'copy',
            },
            {
              id: 'mindmap-xmind-opml',
              label: 'XMind / OPML',
              extensions: ['.xmind', '.opml'],
              icon: 'mindmap',
              mode: 'convert',
            },
          ],
          importOptions: [{
            id: 'markdown-as-mindmap',
            label: '将 Markdown 转为思维导图',
          }],
        }),
        'mind-map document editor',
      );
      ctx.effect(
        () => ipc.registerMany([
          {
            channel: 'document.mindMapSuggest',
            handler: async (_event, request) => {
              try {
                const proposal = await suggestMindMapBranches(
                  completion,
                  request as MindMapSuggestionRequest,
                );
                return ipc.ok(proposal);
              } catch (cause) {
                return ipc.fail(
                  'mind_map_ai_failed',
                  cause instanceof Error
                    ? cause.message
                    : 'AI 生成失败，请重试。',
                );
              }
            },
          },
        ]),
        'mind-map IPC handlers',
      );
      ctx.effect(
        () => () => canvas.dispose(),
        'mind-map canvas runtime',
      );
      ctx.effect(
        () => canvas.registerHandlers(),
        'mind-map canvas handlers',
      );
      ctx.effect(
        () => importers.register(mindMapImportConverter),
        'mind-map importers',
      );
      return ctx.effect(
        () => capabilities.registerPack(pack),
        'mind-map AI capabilities',
      );
    },
  };
}

/**
 * Full mind-map editor plugin. Installation state gates one Cordis child fiber
 * which owns backend import, renderer handshake, AI tools, MCP, prompts,
 * skills, context, and result presentation as one hot-pluggable unit.
 */
export function createMindMapRuntimePlugin(
  options: MindMapRuntimePluginOptions,
): Plugin<unknown> {
  const gate = createAvailabilityGatePlugin(
    'editor-mindmap-availability',
    {
      available: () => options.availability.available('mindmap'),
      subscribe: listener => options.availability.subscribe(listener),
      createPlugin: () => createInstalledMindMapPlugin(options),
      ...(options.onError ? { onError: options.onError } : {}),
    },
  );
  return {
    name: 'editor-mindmap-runtime',
    apply(ctx: Context) {
      ctx.plugin(gate);
    },
  };
}
