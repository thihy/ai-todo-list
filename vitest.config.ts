import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

export default defineConfig({
  test: {
    environment: 'node',
    // Real Windows filesystem, Git and MXC tests share host process/I/O capacity.
    maxWorkers: process.platform === 'win32' ? 4 : undefined,
    minWorkers: 1,
    include: ['tests/unit/**/*.spec.ts', 'tests/unit/**/*.spec.tsx'],
    server: { deps: { inline: ['@excalidraw/excalidraw', 'roughjs'] } },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      thresholds: { lines: 80, functions: 80, branches: 70, statements: 80 },
    },
  },
  resolve: {
    alias: {
      '@shared': resolve('src/shared'),
      '@main': resolve('src/main'),
    },
  },
});
