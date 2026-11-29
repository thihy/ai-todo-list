import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const roots: string[] = [];

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value, null, 2));
}

function makePackage(
  root: string,
  name: string,
  dependencies: Record<string, string> = {},
  manifest: Record<string, unknown> = {},
): string {
  const dir = join(root, 'packages', name.replace('@ai-todo/', ''));
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeJson(join(dir, 'package.json'), {
    name,
    private: true,
    exports: { '.': './dist/index.js' },
    dependencies,
    ...manifest,
  });
  writeFileSync(join(dir, 'src', 'index.ts'), 'export const value = 1;\n');
  return dir;
}

describe('package boundary checker', () => {
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  it('rejects deep imports, renderer-to-main imports, and package cycles', () => {
    const root = mkdtempSync(join(tmpdir(), 'todo-package-boundaries-'));
    roots.push(root);

    makePackage(root, '@ai-todo/contracts');
    makePackage(root, '@ai-todo/main');
    const ui = makePackage(root, '@ai-todo/app-ui', {
      '@ai-todo/contracts': 'workspace:*',
      '@ai-todo/main': 'workspace:*',
    });
    writeFileSync(join(ui, 'src', 'index.ts'), [
      "import '@ai-todo/contracts/src/private';",
      "import '@ai-todo/main';",
      "import 'electron';",
      "import 'node:fs';",
    ].join('\n'));

    makePackage(root, '@ai-todo/cycle-a', { '@ai-todo/cycle-b': 'workspace:*' });
    makePackage(root, '@ai-todo/cycle-b', { '@ai-todo/cycle-a': 'workspace:*' });

    let output = '';
    try {
      execFileSync(process.execPath, [
        resolve('scripts/check-package-boundaries.mjs'),
        '--root',
        root,
      ], { encoding: 'utf8', stdio: 'pipe' });
    } catch (error) {
      output = String((error as { stderr?: string }).stderr ?? '');
    }

    expect(output).toContain('deep import "@ai-todo/contracts/src/private"');
    expect(output).toContain('renderer package @ai-todo/app-ui cannot import privileged module "@ai-todo/main"');
    expect(output).toContain('renderer package @ai-todo/app-ui cannot import privileged module "electron"');
    expect(output).toContain('renderer package @ai-todo/app-ui cannot import privileged module "node:fs"');
    expect(output).toContain('workspace dependency cycle: @ai-todo/cycle-a -> @ai-todo/cycle-b -> @ai-todo/cycle-a');
  });

  it('distinguishes renderer entry points from main package roots', () => {
    const root = mkdtempSync(join(tmpdir(), 'todo-package-surfaces-'));
    roots.push(root);

    makePackage(root, '@ai-todo/contracts');
    makePackage(root, '@ai-todo/app-ui');
    const tasks = makePackage(root, '@ai-todo/tasks', {
      '@ai-todo/app-ui': 'workspace:*',
      '@ai-todo/contracts': 'workspace:*',
      '@ai-todo/documents': 'workspace:*',
    }, {
      exports: {
        '.': './dist/index.js',
        './renderer': './dist/renderer/index.js',
      },
      todoPackage: {
        surface: 'main',
        rendererSource: 'src/renderer',
        rendererFeature: true,
      },
    });
    makePackage(root, '@ai-todo/documents', {}, {
      exports: {
        '.': './dist/index.js',
        './renderer': './dist/renderer/index.js',
      },
      todoPackage: {
        surface: 'main',
        rendererSource: 'src/renderer',
        rendererFeature: true,
      },
    });
    const ui = makePackage(root, '@ai-todo/app-ui', {
      '@ai-todo/tasks': 'workspace:*',
    });
    writeFileSync(join(ui, 'src', 'index.ts'), [
      "import '@ai-todo/tasks';",
      "import '@ai-todo/tasks/renderer';",
    ].join('\n'));

    mkdirSync(join(tasks, 'src', 'renderer'), { recursive: true });
    writeFileSync(join(tasks, 'src', 'renderer', 'index.ts'), [
      "import '@ai-todo/app-ui';",
      "import '@ai-todo/contracts';",
      "import '@ai-todo/documents/renderer';",
      "import '../index.js';",
      "import './helper.js';",
    ].join('\n'));

    let output = '';
    try {
      execFileSync(process.execPath, [
        resolve('scripts/check-package-boundaries.mjs'),
        '--root',
        root,
      ], { encoding: 'utf8', stdio: 'pipe' });
    } catch (error) {
      output = String((error as { stderr?: string }).stderr ?? '');
    }

    expect(output).toContain(
      'packages/app-ui/src/index.ts: renderer package @ai-todo/app-ui cannot import privileged module "@ai-todo/tasks"',
    );
    expect(output).not.toContain('cannot import privileged module "@ai-todo/tasks/renderer"');
    expect(output).toContain(
      'packages/tasks/src/renderer/index.ts: renderer feature @ai-todo/tasks cannot import another feature package "@ai-todo/documents"',
    );
    expect(output).toContain(
      'packages/tasks/src/renderer/index.ts: renderer package @ai-todo/tasks cannot import privileged module "../index.js"',
    );
    expect(output).not.toContain('cannot import privileged module "./helper.js"');
  });
});
