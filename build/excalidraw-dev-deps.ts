// Excalidraw's CommonJS runtime dependencies — the one thing that makes
// `pnpm dev` work on the drawing surface.
//
// Excalidraw is deliberately kept out of Vite's dependency pre-bundler: the
// native-actions plugin has to rewrite its published source (see
// `build/excalidraw-native-actions.ts`), and the plugin only ever sees the
// raw file. The side effect is that Vite's dependency scanner never walks
// into the package, so the dependencies Excalidraw imports — directly and
// transitively — stay un-pre-bundled. Vite then serves them straight from
// /@fs/ and the browser parses them as ESM, which fails at link time with
//   "The requested module '.../es6-promise-pool.js' does not provide an
//    export named 'default'".
//
// Forcing them through the optimizer lets esbuild perform the CommonJS
// interop, and Vite rewrites the bare imports inside the Excalidraw bundle to
// the optimized copies. `pnpm build` never saw the problem: Rollup handles
// CommonJS there.
//
// `findCommonJsRuntimeDeps()` recomputes the set from the installed bundle so
// `tests/unit/excalidraw-dev-deps.spec.ts` can prove the list stays honest.

import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const EXCALIDRAW_PACKAGE_DIR = resolve('node_modules/@excalidraw/excalidraw');
const EXCALIDRAW_DEV_BUNDLE_DIR = join(EXCALIDRAW_PACKAGE_DIR, 'dist', 'dev');
const RENDERER_ROOT = resolve('packages/desktop/app/renderer');

/**
 * Conditions Vite applies for an ESM importer, walked in the order the
 * `exports` map of a package declares them. `require` and `types` are
 * deliberately absent: the renderer never loads a dependency through them.
 */
const RESOLVE_CONDITIONS = ['module', 'browser', 'import', 'development|production'];

/** Package name of a bare specifier — `@scope/name/sub` → `@scope/name`. */
export function packageNameOf(specifier: string): string {
  return specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]!;
}

/**
 * Packages that must go through `optimizeDeps.include` — see the module
 * header for why. `findCommonJsRuntimeDeps()` recomputes this set from the
 * installed bundle; the unit test keeps the two in sync.
 */
export const EXCALIDRAW_CJS_RUNTIME_DEPS = [
  '@braintree/sanitize-url',
  'es6-promise-pool',
  'fuzzy',
  'lodash.debounce',
  'lodash.throttle',
  'pica',
  'png-chunk-text',
  'png-chunks-encode',
  'png-chunks-extract',
  'use-sync-external-store/shim/with-selector.js',
];

interface PackageManifest {
  name?: string;
  type?: string;
  main?: string;
  module?: string;
  browser?: string | Record<string, unknown>;
  exports?: unknown;
}

/** `export …` / `import …` at statement level — a minified bundle may keep
 *  `export{a as b}` in the middle of a line, so `;` counts as a boundary. */
const ESM_SYNTAX = /(^|[\n;{}])\s*(?:export\s*(?:\{|\*|default|const|let|var|function|class|async)|import\s*(?:[\s{*'"]|\/\*))/;
const CJS_SYNTAX = /(?:^|[^\w.$])module\.exports|(?:^|[^\w.$])exports\s*[.[]/;
const REQUIRE_CALL = /(?:^|[^\w.$])require\s*\(/;

/** Bare (`import x from "pkg"`) and dynamic module specifiers in a source. */
const IMPORT_PATTERN = /(?:^|\n)\s*(?:import|export)\b[^;'"`]*?\bfrom\s*["']([^"']+)["']|(?:^|\n)\s*import\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)/g;

/**
 * The React plugin injects the JSX runtime import while transforming the
 * renderer's sources, so the dependency scanner discovers it even though no
 * source file names it.
 */
const SCANNER_INJECTED = ['react/jsx-dev-runtime', 'react/jsx-runtime'];

function readManifest(file: string): PackageManifest | null {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as PackageManifest;
  } catch {
    return null;
  }
}

/** The target an `exports` value points at, honouring Vite's conditions. */
function pickTarget(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key === 'default' || !RESOLVE_CONDITIONS.includes(key)) continue;
    const target = pickTarget(record[key]);
    if (target) return target;
  }
  return 'default' in record ? pickTarget(record['default']) : null;
}

/** Resolve `subpath` (empty for the package root) through the `exports` map. */
function matchExports(manifest: PackageManifest, subpath: string): string | null {
  const exported = manifest.exports;
  if (!exported) return null;
  if (typeof exported === 'string' || Array.isArray(exported)) {
    return subpath ? null : pickTarget(exported);
  }
  const map = exported as Record<string, unknown>;
  const key = subpath ? `./${subpath}` : '.';
  if (key in map) return pickTarget(map[key]);
  for (const [pattern, value] of Object.entries(map)) {
    const star = pattern.indexOf('*');
    if (star < 0) continue;
    const head = pattern.slice(0, star);
    const tail = pattern.slice(star + 1);
    if (!key.startsWith(head) || !key.endsWith(tail)) continue;
    if (key.length < head.length + tail.length) continue;
    const target = pickTarget(value);
    if (target) return target.replaceAll('*', key.slice(head.length, key.length - tail.length));
  }
  return null;
}

/** The entry file Vite's resolver picks for a package root. */
function packageEntry(manifest: PackageManifest): string | null {
  if (typeof manifest.browser === 'string') return manifest.browser;
  if (typeof manifest.module === 'string') return manifest.module;
  if (typeof manifest.main === 'string') return manifest.main;
  return 'index.js';
}

/** Resolve a relative entry to a real file, probing the usual extensions. */
function probeFile(base: string): string | null {
  const candidates = [base, `${base}.js`, `${base}.mjs`, `${base}.cjs`, join(base, 'index.js')];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      return null;
    }
  }
  return null;
}

/** Directory of `specifier`'s package, resolved from `importerDir` so the
 *  version matches what the importing package actually depends on. */
function packageDirFor(specifier: string, importerDir: string): string | null {
  const packageName = packageNameOf(specifier);
  const requireFrom = createRequire(join(importerDir, 'index.js'));
  try {
    const file = requireFrom.resolve(specifier);
    // A subpath import resolves straight to the file; walk up to the package.
    let dir = dirname(file);
    while (dir !== dirname(dir)) {
      const manifest = readManifest(join(dir, 'package.json'));
      if (manifest?.name === packageName) return dir;
      dir = dirname(dir);
    }
  } catch {
    // The `exports` map may hide the package root; fall back to the sibling
    // layout pnpm uses inside its store.
    const sibling = resolve(importerDir, '..', '..', packageName);
    if (existsSync(join(sibling, 'package.json'))) return sibling;
  }
  return null;
}

/**
 * The file Vite would serve for `specifier` when it is imported from
 * `importerDir`. Resolution is per-importer (pnpm gives every package its own
 * dependency versions) and honours the `exports` map with Vite's conditions.
 */
export function resolveViteEntry(specifier: string, importerDir = EXCALIDRAW_PACKAGE_DIR): string | null {
  const packageDir = packageDirFor(specifier, importerDir);
  if (!packageDir) return null;
  const manifest = readManifest(join(packageDir, 'package.json'));
  if (!manifest) return null;

  const subpath = specifier.slice(packageNameOf(specifier).length).replace(/^\//, '');
  const exported = matchExports(manifest, subpath);
  const target = exported
    ? resolve(packageDir, exported)
    : subpath
      ? resolve(packageDir, subpath)
      : resolve(packageDir, packageEntry(manifest) ?? 'index.js');
  if (target.endsWith('.json')) return target;
  return probeFile(target);
}

/** Bare (non-relative) module specifiers a source file imports. */
export function extractBareImports(source: string): string[] {
  const found = new Set<string>();
  for (const match of source.matchAll(IMPORT_PATTERN)) {
    const specifier = match[1] ?? match[2] ?? match[3];
    if (!specifier || specifier.startsWith('.') || specifier.startsWith('/')) continue;
    found.add(specifier);
  }
  return [...found];
}

/** Bare (non-relative) module specifiers Excalidraw's dev bundle imports. */
export function collectBareImports(bundleDir = EXCALIDRAW_DEV_BUNDLE_DIR): string[] {
  if (!existsSync(bundleDir)) return [];
  const found = new Set<string>();
  for (const entry of readdirSync(bundleDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
    for (const specifier of extractBareImports(readFileSync(join(bundleDir, entry.name), 'utf8'))) {
      found.add(specifier);
    }
  }
  return [...found].sort();
}

/**
 * Bare module specifiers the renderer's own sources import. Vite's dependency
 * scanner walks the app entry points, so those are pre-bundled no matter what
 * Excalidraw imports — they never need an explicit `optimizeDeps.include`
 * entry.
 */
export function collectAppBareImports(root = RENDERER_ROOT): string[] {
  if (!existsSync(root)) return [];
  const found = new Set<string>(SCANNER_INJECTED);
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.(?:ts|tsx)$/.test(entry.name)) continue;
      for (const specifier of extractBareImports(readFileSync(full, 'utf8'))) found.add(specifier);
    }
  };
  walk(root);
  return [...found].sort();
}

function realPath(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    return file;
  }
}

/**
 * CommonJS dependencies inside Excalidraw's runtime graph that Vite would
 * otherwise serve raw. These are the specifiers that must be listed in
 * `optimizeDeps.include`.
 *
 * The walk follows bare imports transitively: Excalidraw imports ESM packages
 * that in turn import CommonJS ones (`tunnel-rat` → `zustand` →
 * `use-sync-external-store/shim/with-selector.js`), and every CommonJS file
 * in that graph needs the optimizer's interop.
 */
export function findCommonJsRuntimeDeps(): string[] {
  // Files the app's own scanner already pre-bundles.
  const alreadyBundled = new Set<string>();
  for (const specifier of collectAppBareImports()) {
    const file = resolveViteEntry(specifier, RENDERER_ROOT);
    if (file) alreadyBundled.add(realPath(file));
  }

  const visited = new Set<string>();
  const queue: Array<{ specifier: string; importerDir: string }> = collectBareImports().map(specifier => ({
    specifier,
    importerDir: EXCALIDRAW_DEV_BUNDLE_DIR,
  }));
  const commonjs: string[] = [];

  while (queue.length) {
    const { specifier, importerDir } = queue.shift()!;
    const file = resolveViteEntry(specifier, importerDir);
    if (!file) continue;
    const key = realPath(file);
    if (visited.has(key) || alreadyBundled.has(key)) continue;
    visited.add(key);
    if (file.endsWith('.json')) continue;

    const source = readFileSync(file, 'utf8');
    if (!ESM_SYNTAX.test(source)) {
      // CommonJS — esbuild handles its internal `require` calls once the
      // package goes through the optimizer.
      if (CJS_SYNTAX.test(source) || REQUIRE_CALL.test(source)) commonjs.push(specifier);
      continue;
    }
    // ESM — keep walking into the packages it pulls in.
    const nextDir = dirname(file);
    for (const dependency of extractBareImports(source)) queue.push({ specifier: dependency, importerDir: nextDir });
  }
  return [...new Set(commonjs)].sort();
}
