import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.spec.ts', 'tests/unit/**/*.spec.tsx'],
  },
  resolve: {
    alias: {
      '@ai-todo/contracts': resolve('../contracts/src/index.ts'),
    },
  },
});
