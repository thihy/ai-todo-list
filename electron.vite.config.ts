import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { excalidrawNativeActionsPlugin } from './build/excalidraw-native-actions';
import { EXCALIDRAW_CJS_RUNTIME_DEPS } from './build/excalidraw-dev-deps';

// Keep SDK and native dependencies external for runtime module resolution.
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@shared': resolve('src/shared'),
        '@main': resolve('src/main'),
      },
    },
    build: {
      rollupOptions: {
        input: { index: resolve('src/main/index.ts') },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: { '@shared': resolve('src/shared') },
    },
    // Electron 33's sandboxed preload must be CommonJS; with package.json
    // "type": "module", the default output is .mjs (ESM), which sandbox mode
    // refuses to load and leaves window.todoList undefined. Force CJS + .cjs so
    // the preload actually runs.
    build: {
      rollupOptions: {
        input: { index: resolve('src/preload/index.ts') },
        output: {
          format: 'cjs',
          entryFileNames: '[name].cjs',
        },
      },
    },
  },
  renderer: {
    root: resolve('src/renderer'),
    resolve: {
      alias: {
        '@shared': resolve('src/shared'),
        '@renderer': resolve('src/renderer'),
      },
    },
    plugins: [excalidrawNativeActionsPlugin(), react()],
    optimizeDeps: {
      // The native-actions plugin has to rewrite Excalidraw's published
      // source, so the package itself stays out of the pre-bundler. The side
      // effect is that Vite's dependency scanner never walks into it, and the
      // CommonJS runtime dependencies it imports stay un-pre-bundled: Vite
      // serves them raw from /@fs/ and the browser parses them as ESM, which
      // fails with "does not provide an export named 'default'".
      // Force them through the optimizer so esbuild performs the interop.
      exclude: ['@excalidraw/excalidraw'],
      include: [...EXCALIDRAW_CJS_RUNTIME_DEPS],
    },
    server: {
      port: 8001,
      strictPort: true,
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/renderer/index.html'),
          capture: resolve('src/renderer/capture.html'),
          screenshot: resolve('src/renderer/screenshot.html'),
          pet: resolve('src/renderer/pet.html'),
        },
      },
    },
  },
});
