// Guards the `optimizeDeps.include` list that keeps Excalidraw's CommonJS
// runtime dependencies loadable in `pnpm dev`.
//
// Excalidraw stays out of Vite's pre-bundler (the native-actions plugin has to
// rewrite its published source), so the dependency scanner never walks into it
// and its CommonJS dependencies are served to the browser raw — which fails
// with "does not provide an export named 'default'". The renderer config
// therefore has to list them explicitly.
//
// The list is recomputed here from the installed bundle, so an Excalidraw
// upgrade that adds a CommonJS dependency fails this test instead of failing
// silently in the browser.

import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  EXCALIDRAW_CJS_RUNTIME_DEPS,
  collectBareImports,
  findCommonJsRuntimeDeps,
  resolveViteEntry,
} from '../../build/excalidraw-dev-deps';

it('lists every CommonJS runtime dependency of the installed Excalidraw bundle', () => {
  expect(findCommonJsRuntimeDeps()).toEqual([...EXCALIDRAW_CJS_RUNTIME_DEPS].sort());
});

it('resolves the Excalidraw dependencies to the same files Vite serves', () => {
  // Spot-check the resolution against the published bundle: Excalidraw imports
  // these as bare specifiers, and Vite has to pick the very same entry.
  expect(resolveViteEntry('es6-promise-pool')).toMatch(/es6-promise-pool[/\\]es6-promise-pool\.js$/);
  expect(resolveViteEntry('lodash.throttle')).toMatch(/lodash\.throttle[/\\]index\.js$/);
  expect(resolveViteEntry('roughjs/bin/rough')).toMatch(/roughjs[/\\]bin[/\\]rough\.js$/);
  expect(resolveViteEntry('use-sync-external-store/shim/with-selector.js'))
    .toMatch(/use-sync-external-store[/\\]shim[/\\]with-selector\.js$/);
  // A dual package must resolve to its ESM build, not the CommonJS one.
  expect(resolveViteEntry('perfect-freehand')).toMatch(/perfect-freehand[/\\]dist[/\\]esm[/\\]index\.js$/);
  expect(resolveViteEntry('pako')).toMatch(/pako[/\\]dist[/\\]pako\.esm\.mjs$/);
});

it('finds the bare imports Excalidraw relies on', () => {
  const imports = collectBareImports();
  expect(imports).toContain('es6-promise-pool');
  expect(imports).toContain('png-chunks-encode');
  expect(imports).toContain('roughjs/bin/rough');
  expect(imports.some(specifier => specifier.startsWith('.'))).toBe(false);
});

it('keeps the renderer config wired to the shared dependency list', () => {
  const config = readFileSync('electron.vite.config.ts', 'utf8');
  expect(config).toMatch(/exclude:\s*\[[\s\S]*?['"]@excalidraw\/excalidraw['"][\s\S]*?\],/);
  expect(config).toContain('include: [...EXCALIDRAW_CJS_RUNTIME_DEPS]');
});
