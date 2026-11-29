import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.spec.ts'],
  },
  resolve: {
    alias: {
      '@ai-todo/app-ui': resolve('../app-ui/src/index.ts'),
      '@ai-todo/contracts': resolve('../contracts/src/index.ts'),
      '@ai-todo/kernel': resolve('../kernel/src/index.ts'),
      '@ai-todo/platform': resolve('../platform/src/index.ts'),
    },
  },
});
