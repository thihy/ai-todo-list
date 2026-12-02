import {
  APP_SERVICE_KEYS,
  DRAWING_EXTENSION_SERVICE_ID,
  type AppFocus,
  type AppIpcService,
  type DrawingApplyPayload,
  type DrawingContextRequest,
  type DrawingEngineCommand,
  type DrawingExportPayload,
  type DrawingExtensionService,
  type DrawingScene,
  type ULID,
} from '@ai-todo/contracts';
import {
  createAvailabilityGatePlugin,
  type Context,
  type Plugin,
} from '@ai-todo/kernel';
import type { TaskFileIndex } from '@ai-todo/documents';
import {
  createDrawingAICapabilityPack,
  type DrawingAICapabilityDependencies,
} from './ai-capabilities.js';
import { DrawingCanvasHost } from './canvas-host.js';
import {
  DrawingStore,
  type DrawingStoreMutation,
} from './drawing-store.js';
import { drawingDocumentFileType } from './document-file-type.js';
import { drawingVersionDescription } from './version-description.js';
import { drawingVersionCodec } from './version-codec.js';

export interface DrawingPluginAvailability {
  available(id: string): boolean;
  subscribe(listener: () => void): () => void;
}

export interface DrawingCanvasPorts {
  broadcast(channel: string, payload: unknown): void;
  sendToOwner(ownerId: number, channel: string, payload: unknown): void;
  activeOwnerId(): number | undefined;
  navigate(todoId: string, drawingId: string): void;
  log?(message: string): void;
}

export interface DrawingRuntimePluginOptions {
  readonly availability: DrawingPluginAvailability;
  /**
   * Resolve files owned by this plugin package. The document package store is
   * only a locator; this Cordis plugin still owns the AI contributions.
   */
  readonly resolveResource?: (
    relativePath: string,
  ) => string | null | undefined;
  readonly storage: {
    readonly resolveTaskDir: (id: ULID) => string;
    readonly files: TaskFileIndex;
  };
  readonly focus: () => AppFocus | null;
  readonly canvas: DrawingCanvasPorts;
  readonly commitAll: (message: string) => void;
  readonly onChange: (kind: 'drawings' | 'content') => void;
  readonly onError?: (error: Error) => void;
}

const DRAWING_SERVICES = [
  APP_SERVICE_KEYS.ipc,
  APP_SERVICE_KEYS.aiTools,
  APP_SERVICE_KEYS.documentEditors,
  APP_SERVICE_KEYS.extensions,
] as const;

function mutationMessage(mutation: DrawingStoreMutation): string {
  switch (mutation.type) {
    case 'save':
      return '保存绘图';
    case 'delete':
      return '删除绘图';
    case 'rename':
      return '重命名绘图';
    case 'thumbnail':
      return '更新绘图缩略图';
    case 'render':
      return '生成绘图预览';
  }
}

/**
 * Drawing mutations affect both the drawing projections and the task-file tab
 * list. This policy belongs to the drawing plugin because the plugin owns the
 * store and its AI tools.
 */
export function drawingMutationScopes(
  _mutation: DrawingStoreMutation,
): readonly ['drawings', 'content'] {
  return ['drawings', 'content'];
}

export function createDrawingCanvasHost(
  ports: DrawingCanvasPorts,
): DrawingCanvasHost {
  return new DrawingCanvasHost({
    activeOwner: ports.activeOwnerId,
    send: (payload: DrawingApplyPayload) =>
      ports.broadcast('app:drawing-apply', payload),
    sendExport: (payload: DrawingExportPayload) =>
      ports.broadcast('app:drawing-export', payload),
    sendContext: (payload: DrawingContextRequest, ownerId: number) => {
      if (ownerId < 0) throw new Error('实时画布渲染进程不可用');
      ports.sendToOwner(ownerId, 'app:drawing-context', payload);
    },
    sendEngine: (payload: DrawingEngineCommand, ownerId: number) => {
      if (ownerId < 0) throw new Error('实时画布渲染进程不可用');
      ports.sendToOwner(ownerId, 'app:drawing-engine', payload);
    },
    navigate: ports.navigate,
    log: ports.log ?? (() => undefined),
  });
}

function createInstalledDrawingPlugin(
  options: DrawingRuntimePluginOptions,
): Plugin<unknown> {
  return {
    name: 'editor-drawing-installed',
    inject: DRAWING_SERVICES,
    apply(ctx: Context) {
      const ipc: AppIpcService | undefined = ctx.get(APP_SERVICE_KEYS.ipc);
      const capabilities = ctx.get(APP_SERVICE_KEYS.aiTools);
      const editors = ctx.get(APP_SERVICE_KEYS.documentEditors);
      const extensions = ctx.get(APP_SERVICE_KEYS.extensions);
      if (!ipc) throw new Error('app.ipc is unavailable');
      if (!capabilities) throw new Error('ai.tools is unavailable');
      if (!editors) throw new Error('documents.editors is unavailable');
      if (!extensions) throw new Error('app.extensions is unavailable');

      const drawings = new DrawingStore(
        options.storage.resolveTaskDir,
        options.storage.files,
      );
      const host = createDrawingCanvasHost(options.canvas);
      const skillFilePath = options.resolveResource?.(
        'skills/drawing-mcp/SKILL.md',
      );
      const dependencies: DrawingAICapabilityDependencies = {
        drawings,
        host,
        focus: options.focus,
        ...(skillFilePath ? { skillFilePath } : {}),
      };
      const pack = createDrawingAICapabilityPack(dependencies);

      const extensionService: DrawingExtensionService = {
        list: todoId => drawings.list(todoId as ULID),
        get: id => drawings.get(id as ULID),
        read: id => drawings.read(id as ULID) as DrawingScene,
        save: (todoId, scene, id, title) => drawings.save(
          todoId as ULID,
          scene,
          id as ULID | undefined,
          title,
        ),
        delete: id => drawings.delete(id as ULID),
      };

      ctx.effect(
        () => extensions.register(
          DRAWING_EXTENSION_SERVICE_ID,
          extensionService,
        ),
        'drawing SDK extension service',
      );
      ctx.effect(
        () => drawings.subscribe(mutation => {
          for (const scope of drawingMutationScopes(mutation)) {
            options.onChange(scope);
          }
          options.commitAll(mutationMessage(mutation));
        }),
        'drawing mutation notifications',
      );
      ctx.effect(
        () => editors.register({
          id: 'drawing',
          kinds: ['drawing'],
          fileTypes: [drawingDocumentFileType],
          versionCodec: drawingVersionCodec,
          importFormats: [{
            id: 'excalidraw',
            label: 'Excalidraw',
            extensions: ['.excalidraw'],
            icon: 'drawing',
            mode: 'copy',
          }],
          versionDescription: drawingVersionDescription,
        }),
        'drawing document editor',
      );

      const fail = (code: string, error: unknown) =>
        ipc.fail(code, error instanceof Error ? error.message : String(error));

      ctx.effect(
        () => ipc.registerMany([
          {
            channel: 'drawing.contextResult',
            handler: (event, request) => {
              host.contextResult(request as never, event.sender.id);
              return ipc.ok(undefined);
            },
          },
          {
            channel: 'drawing.engineResult',
            handler: (event, request) => {
              host.engineResult(request as never, event.sender.id);
              return ipc.ok(undefined);
            },
          },
          {
            channel: 'drawing.exported',
            handler: (_event, request) => {
              host.exported(request as never);
              return ipc.ok(undefined);
            },
          },
          {
            channel: 'drawing.canvasReady',
            handler: (event, request) => {
              try {
                host.canvasReady(
                  { drawingId: (request as { drawingId: string }).drawingId },
                  event.sender.id,
                );
                return ipc.ok(undefined);
              } catch (error) {
                return fail('canvas_ready_failed', error);
              }
            },
          },
          {
            channel: 'drawing.canvasGone',
            handler: (event, request) => {
              try {
                host.canvasGone(
                  (request as { drawingId: string }).drawingId,
                  event.sender.id,
                );
                return ipc.ok(undefined);
              } catch (error) {
                return fail('canvas_gone_failed', error);
              }
            },
          },
          {
            channel: 'drawing.applied',
            handler: (_event, request) => {
              try {
                host.applied(request as {
                  opId: string;
                  drawingId: string;
                  ok: boolean;
                  error?: string;
                });
                return ipc.ok(undefined);
              } catch (error) {
                return fail('applied_failed', error);
              }
            },
          },
          {
            channel: 'drawing.export',
            handler: async (_event, request) => {
              try {
                const drawing = drawings.get(
                  (request as { id: string }).id as ULID,
                );
                if (!drawing) return ipc.fail('export_failed', '找不到绘图。');
                const result = await host.exportDrawing(
                  drawing.todoId,
                  drawing.id,
                );
                return result.ok
                  ? ipc.ok(result)
                  : ipc.fail('export_failed', result.error ?? '导出失败');
              } catch (error) {
                return fail('export_failed', error);
              }
            },
          },
          {
            channel: 'drawing.list',
            handler: (_event, request) => {
              try {
                return ipc.ok(drawings.list(
                  (request as { todoId: string }).todoId as ULID,
                ));
              } catch (error) {
                return fail('list_failed', error);
              }
            },
          },
          {
            channel: 'drawing.read',
            handler: (_event, request) => {
              try {
                return ipc.ok(drawings.read(
                  (request as { id: string }).id as ULID,
                ));
              } catch (error) {
                return fail('read_failed', error);
              }
            },
          },
          {
            channel: 'drawing.save',
            handler: (_event, request) => {
              try {
                const input = request as {
                  todoId: string;
                  scene: DrawingScene;
                  id?: string;
                  title?: string;
                };
                return ipc.ok(drawings.save(
                  input.todoId as ULID,
                  input.scene,
                  input.id as ULID | undefined,
                  input.title,
                ));
              } catch (error) {
                return fail('save_failed', error);
              }
            },
          },
          {
            channel: 'drawing.delete',
            handler: (_event, request) => {
              try {
                drawings.delete((request as { id: string }).id as ULID);
                return ipc.ok(undefined);
              } catch (error) {
                return fail('delete_failed', error);
              }
            },
          },
          {
            channel: 'drawing.rename',
            handler: (_event, request) => {
              try {
                const input = request as { id: string; title: string };
                const meta = drawings.rename(
                  input.id as ULID,
                  input.title,
                );
                return meta
                  ? ipc.ok(meta)
                  : ipc.fail('rename_failed', 'drawing not found after rename');
              } catch (error) {
                return fail('rename_failed', error);
              }
            },
          },
          {
            channel: 'drawing.setThumb',
            handler: (_event, request) => {
              try {
                const input = request as { id: string; dataUrl: string };
                drawings.setThumb(input.id as ULID, input.dataUrl);
                return ipc.ok(undefined);
              } catch (error) {
                return fail('thumb_failed', error);
              }
            },
          },
        ]),
        'drawing IPC handlers',
      );
      return ctx.effect(
        () => capabilities.registerPack(pack),
        'drawing AI capabilities',
      );
    },
  };
}

/**
 * Complete optional drawing capability. Installation state gates one Cordis
 * child fiber which owns the store, IPC, live canvas, AI tools, MCP, prompt,
 * skill, context, result presentation, and SDK extension service.
 */
export function createDrawingRuntimePlugin(
  options: DrawingRuntimePluginOptions,
): Plugin<unknown> {
  const gate = createAvailabilityGatePlugin(
    'editor-drawing-availability',
    {
      available: () => options.availability.available('drawing'),
      subscribe: listener => options.availability.subscribe(listener),
      createPlugin: () => createInstalledDrawingPlugin(options),
      ...(options.onError ? { onError: options.onError } : {}),
    },
  );
  return {
    name: 'editor-drawing-runtime',
    apply(ctx: Context) {
      ctx.plugin(gate);
    },
  };
}
