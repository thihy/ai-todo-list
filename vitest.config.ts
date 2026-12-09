import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

export default defineConfig({
  esbuild: {
    jsx: 'automatic',
  },
  test: {
    environment: 'node',
    // Real Windows filesystem, Git and MXC tests share host process/I/O capacity.
    maxWorkers: process.platform === 'win32' ? 4 : undefined,
    minWorkers: 1,
    include: ['tests/unit/**/*.spec.ts', 'tests/unit/**/*.spec.tsx'],
    server: {
      deps: {
        inline: ['electron', '@excalidraw/excalidraw', 'roughjs', /@bitclub\.ai\/opendesk-office/],
      },
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      thresholds: { lines: 80, functions: 80, branches: 70, statements: 80 },
    },
  },
  resolve: {
    alias: {
      '@ai-todo/plugin-editor-drawing/main': resolve('packages/plugin-editor-drawing/src/main/index.ts'),
      '@ai-todo/plugin-editor-drawing/editor': resolve('packages/plugin-editor-drawing/src/editor.ts'),
      '@ai-todo/plugin-editor-drawing/annotations': resolve('packages/plugin-editor-drawing/src/annotations.ts'),
      '@ai-todo/plugin-editor-drawing/apply': resolve('packages/plugin-editor-drawing/src/apply.ts'),
      '@ai-todo/plugin-editor-drawing/export': resolve('packages/plugin-editor-drawing/src/export.ts'),
      '@ai-todo/plugin-editor-drawing/live-context': resolve('packages/plugin-editor-drawing/src/live-context.ts'),
      '@ai-todo/plugin-editor-drawing/live-engine': resolve('packages/plugin-editor-drawing/src/live-engine.ts'),
      '@ai-todo/plugin-editor-drawing/scene-state': resolve('packages/plugin-editor-drawing/src/scene-state.ts'),
      '@ai-todo/plugin-editor-drawing/manifest': resolve('packages/plugin-editor-drawing/src/manifest.ts'),
      '@ai-todo/plugin-editor-drawing/tool-presentation': resolve('packages/plugin-editor-drawing/src/renderer/ToolPresentation.tsx'),
      '@ai-todo/plugin-editor-mindmap/main': resolve('packages/plugin-editor-mindmap/src/main/index.ts'),
      '@ai-todo/plugin-editor-mindmap/editor': resolve('packages/plugin-editor-mindmap/src/editor.ts'),
      '@ai-todo/plugin-editor-mindmap/manifest': resolve('packages/plugin-editor-mindmap/src/manifest.ts'),
      '@ai-todo/plugin-editor-mindmap/protocol': resolve('packages/plugin-editor-mindmap/src/protocol/index.ts'),
      '@ai-todo/plugin-editor-mindmap/tool-presentation': resolve('packages/plugin-editor-mindmap/src/renderer/ToolPresentation.tsx'),
      '@ai-todo/tasks/manifest': resolve('packages/tasks/src/renderer/manifest.ts'),
      '@ai-todo/ai/manifest': resolve('packages/ai/src/renderer/manifest.ts'),
      '@ai-todo/tasks/renderer': resolve('packages/tasks/src/renderer/index.ts'),
      '@ai-todo/documents/renderer': resolve('packages/documents/src/renderer/index.ts'),
      '@ai-todo/ai/renderer': resolve('packages/ai/src/renderer/index.ts'),
      '@ai-todo/plugin-automation/renderer': resolve('packages/plugin-automation/src/renderer/index.ts'),
      '@ai-todo/plugin-pet/renderer': resolve('packages/plugin-pet/src/renderer/index.ts'),
      '@shared': resolve('packages/desktop/app/shared'),
      '@main': resolve('packages/desktop/app/main'),
      '@ai-todo/app-ui': resolve('packages/app-ui/src/index.ts'),
      ...Object.fromEntries([
        'ai-types', 'compact-preferences', 'ipc-schema', 'model-token-limits',
        'screenshot', 'shell-execution', 'todo-list-api',
      ].map(name => [`@ai-todo/contracts/${name}`, resolve(`packages/contracts/src/${name}.ts`)])),
      '@ai-todo/contracts': resolve('packages/contracts/src/index.ts'),
      '@ai-todo/kernel': resolve('packages/kernel/src/index.ts'),
      '@ai-todo/platform': resolve('packages/platform/src/index.ts'),
      '@ai-todo/tasks': resolve('packages/tasks/src/index.ts'),
      '@ai-todo/documents': resolve('packages/documents/src/index.ts'),
      '@ai-todo/ai': resolve('packages/ai/src/index.ts'),
      '@ai-todo/plugin-automation': resolve('packages/plugin-automation/src/index.ts'),
      '@ai-todo/plugin-pet': resolve('packages/plugin-pet/src/index.ts'),
    },
  },
});
