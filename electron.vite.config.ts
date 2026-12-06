import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { excalidrawNativeActionsPlugin } from './build/excalidraw-native-actions';
import { EXCALIDRAW_CJS_RUNTIME_DEPS } from './build/excalidraw-dev-deps';
import { officeAliases, officeHost, officePages, officePreloads, officeRenderer } from './packages/plugin-editor-office/vite-config';

const workspacePackages = [
  '@ai-todo/contracts',
  '@ai-todo/kernel',
  '@ai-todo/platform',
  '@ai-todo/tasks',
  '@ai-todo/documents',
  '@ai-todo/ai',
  '@ai-todo/desktop',
  '@ai-todo/app-ui',
  '@ai-todo/plugin-automation',
  '@ai-todo/plugin-pet',
  '@ai-todo/plugin-editor-drawing',
  '@ai-todo/plugin-editor-mindmap',
  '@ai-todo/plugin-management',
  'pet-agent',
];

interface PackageManifest {
  readonly name?: string;
  readonly todoPackage?: {
    readonly plugin?: {
      readonly renderer?: {
        readonly entry: string;
        readonly source: string;
      };
    };
  };
}

const packagesRoot = resolve('packages');
const pluginPackageInputs = Object.fromEntries(
  readdirSync(packagesRoot, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .flatMap(entry => {
      const manifestPath = resolve(packagesRoot, entry.name, 'package.json');
      let manifest: PackageManifest;
      try {
        manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as PackageManifest;
      } catch {
        return [];
      }
      const renderer = manifest.todoPackage?.plugin?.renderer;
      if (!renderer) return [];
      return [[
        renderer.entry,
        resolve(packagesRoot, entry.name, renderer.source),
      ]];
    }),
);

// Keep SDK and native dependencies external for runtime module resolution.
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: workspacePackages })],
    resolve: {
      alias: {
        ...officeAliases,
        '@shared': resolve('packages/desktop/app/shared'),
        '@main': resolve('packages/desktop/app/main'),
        '@ai-todo/plugin-management': resolve(
          'packages/plugin-management/src/index.ts',
        ),
      },
    },
    build: {
      rollupOptions: {
        external: [/^@bitclub\.ai\/opendesk-office\//],
        input: {
          index: resolve('packages/desktop/app/main/index.ts'),
          'office-host': officeHost,
        },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: [...workspacePackages, '@bitclub.ai/opendesk-office'] })],
    resolve: {
      alias: { ...officeAliases, '@shared': resolve('packages/desktop/app/shared') },
    },
    // Electron 33's sandboxed preload must be CommonJS; with package.json
    // "type": "module", the default output is .mjs (ESM), which sandbox mode
    // refuses to load and leaves window.todoList undefined. Force CJS + .cjs so
    // the preload actually runs.
    build: {
      rollupOptions: {
        input: {
          index: resolve('packages/desktop/app/preload/index.ts'),
          ...officePreloads,
        },
        output: {
          format: 'cjs',
          entryFileNames: '[name].cjs',
        },
      },
    },
  },
  renderer: {
    ...officeRenderer,
    root: resolve('packages/desktop/app/renderer'),
    resolve: {
      alias: {
        ...officeRenderer.resolve.alias,
        ...officeAliases,
        '@shared': resolve('packages/desktop/app/shared'),
        '@renderer': resolve('packages/desktop/app/renderer'),
      },
    },
    plugins: [
      excalidrawNativeActionsPlugin(),
      react(),
      {
        name: 'office-react-resolution',
        enforce: 'pre',
        resolveId(source, importer) {
          if (!importer || !/^(react|react-dom)(\/|$)/.test(source)) return;
          // Office runs in its own renderer and needs the React copy selected by pnpm.
          try {
            const browserSource = /^(react-dom\/(server|static))$/.test(source) ? `${source}.browser` : source;
            const dependency = createRequire(importer.split('?')[0]).resolve(browserSource);
            if (/[/\\]\.pnpm[/\\]react(?:-dom)?@19\./.test(dependency)) return dependency.replaceAll('\\', '/');
          } catch {
            // Virtual module IDs use Vite's default resolver.
          }
        },
      },
    ],
    optimizeDeps: {
      ...officeRenderer.optimizeDeps,
      // The native-actions plugin has to rewrite Excalidraw's published
      // source, so the package itself stays out of the pre-bundler. The side
      // effect is that Vite's dependency scanner never walks into it, and the
      // CommonJS runtime dependencies it imports stay un-pre-bundled: Vite
      // serves them raw from /@fs/ and the browser parses them as ESM, which
      // fails with "does not provide an export named 'default'".
      // Force them through the optimizer so esbuild performs the interop.
      exclude: [
        ...(officeRenderer.optimizeDeps?.exclude ?? []),
        '@excalidraw/excalidraw',
      ],
      include: [...EXCALIDRAW_CJS_RUNTIME_DEPS],
    },
    server: {
      port: 8001,
      strictPort: true,
    },
    build: {
      manifest: true,
      rollupOptions: {
        preserveEntrySignatures: 'exports-only',
        input: {
          index: resolve('packages/desktop/app/renderer/index.html'),
          screenshot: resolve('packages/desktop/app/renderer/screenshot.html'),
          pet: resolve('packages/desktop/app/renderer/pet.html'),
          ...pluginPackageInputs,
          ...officePages,
        },
      },
    },
  },
});
