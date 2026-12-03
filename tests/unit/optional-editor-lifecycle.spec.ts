import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolve } from 'node:path';
import {
  APP_SERVICE_KEYS,
  type AICapabilityPack,
} from '@ai-todo/contracts';
import {
  createApplicationRuntime,
  startPluginManifest,
  type ApplicationRuntime,
  type PluginManifestRuntime,
} from '@ai-todo/kernel';
import {
  DocumentEditorBackendRegistry,
  TaskFileIndex,
} from '@ai-todo/documents';
import {
  createDrawingRuntimePlugin,
  drawingDocumentFileType,
} from '@ai-todo/plugin-editor-drawing/main';

const applications: ApplicationRuntime[] = [];
const manifests: PluginManifestRuntime[] = [];

afterEach(async () => {
  for (const manifest of manifests.splice(0).reverse()) {
    await manifest.dispose();
  }
  for (const application of applications.splice(0).reverse()) {
    await application.dispose();
  }
});

describe('optional editor lifecycle', () => {
  it('atomically installs and removes the drawing backend, MCP, AI pack, and IPC surface', async () => {
    const listeners = new Set<() => void>();
    let installed = false;
    const ipcHandlers = new Map<string, unknown>();
    let activePack: AICapabilityPack | undefined;
    const editors = new DocumentEditorBackendRegistry();
    const notify = () => {
      for (const listener of listeners) listener();
    };
    const application = await createApplicationRuntime();
    applications.push(application);

    const manifest = await startPluginManifest(application.ctx, {
      plugins: [
        {
          id: 'editor-test-services',
          plugin: {
            name: 'editor-test-services',
            apply(ctx) {
              ctx.provide(APP_SERVICE_KEYS.ipc, {
                registerMany(entries: Array<{ channel: string }>) {
                  const channels = entries.map(entry => entry.channel);
                  for (const entry of entries) {
                    ipcHandlers.set(entry.channel, entry);
                  }
                  return () => {
                    for (const channel of channels) ipcHandlers.delete(channel);
                  };
                },
                ok: (data: unknown) => ({ ok: true, data }),
                fail: (code: string, message: string) => ({
                  ok: false,
                  code,
                  message,
                }),
              } as never);
              ctx.provide(APP_SERVICE_KEYS.aiTools, {
                registerPack(pack: AICapabilityPack) {
                  activePack = pack;
                  return () => {
                    if (activePack === pack) activePack = undefined;
                  };
                },
              } as never);
              ctx.provide(APP_SERVICE_KEYS.documentEditors, editors);
              ctx.provide(APP_SERVICE_KEYS.extensions, {
                register: () => () => undefined,
              } as never);
            },
          },
          provides: [
            APP_SERVICE_KEYS.ipc,
            APP_SERVICE_KEYS.aiTools,
            APP_SERVICE_KEYS.documentEditors,
            APP_SERVICE_KEYS.extensions,
          ],
        },
        {
          id: 'editor-drawing',
          tier: 'optional',
          plugin: createDrawingRuntimePlugin({
            availability: {
              available: () => installed,
              subscribe(listener) {
                listeners.add(listener);
                return () => listeners.delete(listener);
              },
            },
            resolveResource: relativePath =>
              installed
                ? resolve('packages/plugin-editor-drawing', relativePath)
                : null,
            storage: {
              resolveTaskDir: () => 'unused',
              files: new TaskFileIndex(
                0,
                Date.now,
                [drawingDocumentFileType],
              ),
            },
            focus: () => null,
            canvas: {
              broadcast: () => undefined,
              sendToOwner: () => undefined,
              activeOwnerId: () => undefined,
              navigate: () => undefined,
            },
            commitAll: () => undefined,
            onChange: () => undefined,
          }),
          requiredServices: [
            APP_SERVICE_KEYS.ipc,
            APP_SERVICE_KEYS.aiTools,
            APP_SERVICE_KEYS.documentEditors,
            APP_SERVICE_KEYS.extensions,
          ],
          shutdown: 'drain',
        },
      ],
    });
    manifests.push(manifest);

    expect(editors.isAvailable('drawing')).toBe(false);
    expect(ipcHandlers.size).toBe(0);

    installed = true;
    notify();
    await vi.waitFor(() => {
      expect(editors.isAvailable('drawing')).toBe(true);
      expect(activePack?.mcpServers?.map(server => server.id))
        .toEqual(['editor-drawing-mcp']);
      expect(activePack?.skills?.map(skill => ({
        name: skill.name,
        source: skill.source,
        filePath: skill.filePath,
      }))).toEqual([{
        name: 'drawing-mcp',
        source: 'plugin:drawing',
        filePath: resolve(
          'packages/plugin-editor-drawing/skills/drawing-mcp/SKILL.md',
        ),
      }]);
      expect(ipcHandlers.has('drawing.read')).toBe(true);
    });

    installed = false;
    notify();
    await vi.waitFor(() => {
      expect(editors.isAvailable('drawing')).toBe(false);
      expect(activePack).toBeUndefined();
      expect(ipcHandlers.size).toBe(0);
    });

    installed = true;
    notify();
    await vi.waitFor(() => {
      expect(editors.isAvailable('drawing')).toBe(true);
      expect(activePack?.mcpServers).toHaveLength(1);
      expect(ipcHandlers.has('drawing.read')).toBe(true);
    });
  });
});
