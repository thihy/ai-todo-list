// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

// resources/*.mjs and *.cjs are standalone Node build/verify scripts, not part of
// the TS build. ESLint's `no-undef` has no idea `Buffer`/`process` exist, so declare
// the Node globals they actually use instead of disabling the rule.
const nodeGlobals = {
  Buffer: 'readonly',
  URL: 'readonly',
  __dirname: 'readonly',
  clearTimeout: 'readonly',
  console: 'readonly',
  process: 'readonly',
  setTimeout: 'readonly',
  fetch: 'readonly',
};

export default tseslint.config(
  {
    ignores: [
      '**/out/**',
      '**/dist/**',
      '**/coverage/**',
      '**/node_modules/**',
      '**/out-tsc/**',
      '**/.codegraph/**',
      '**/.agent-teams/**',
      '**/.temp/**',
      '**/test-results/**',
      '**/playwright-report/**',
      '**/artifacts/**',
      '**/.claude/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['packages/**/src/**/*.tsx', 'packages/desktop/app/renderer/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
    rules: {
      // TypeScript already resolves globals and undefined identifiers.
      'no-undef': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', disallowTypeAnnotations: false },
      ],
    },
  },
  {
    // These modules deliberately strip or reject control characters supplied
    // by users, so matching the control-character range is the behavior under test.
    files: [
      'packages/contracts/src/app-links.ts',
      'packages/contracts/src/web-links.ts',
      'packages/documents/src/document-paths.ts',
      'packages/documents/src/documents.ts',
      'packages/documents/src/inbox.ts',
      'packages/plugin-editor-drawing/src/main/drawing-store.ts',
      'packages/plugin-editor-mindmap/src/mind-map-export.ts',
      'packages/tasks/src/task-paths.ts',
    ],
    rules: {
      'no-control-regex': 'off',
    },
  },
  {
    // Test doubles intentionally use broad values to stand in for Electron,
    // browser, and plugin boundaries that production code types more narrowly.
    files: ['tests/**/*.{ts,tsx}', 'packages/**/tests/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unsafe-function-type': 'off',
    },
  },
  {
    // Node ESM helper scripts.
    files: [
      'resources/**/*.mjs',
      'scripts/**/*.mjs',
      'build/**/*.mjs',
      'packages/**/examples/**/*.mjs',
    ],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: nodeGlobals,
    },
    rules: {
      // These scripts are plain JS run directly by node, so `require()` is only
      // legal in the .cjs CommonJS variants — never in .mjs.
      '@typescript-eslint/no-require-imports': 'error',
    },
  },
  {
    // CommonJS Electron helper scripts (run via `electron resources/...`).
    files: ['resources/**/*.cjs', 'scripts/**/*.cjs', 'build/**/*.cjs', 'packages/**/examples/**/*.cjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: { ...nodeGlobals, require: 'readonly', module: 'writable' },
    },
    rules: {
      // `require()` is the whole point of a .cjs file.
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  {
    // ESLint parses package.json as an ES module, so statement-level rules
    // misfire on a JSON document. Only the Pi SDK pinning rule below is
    // meaningful.
    files: ['package.json'],
    rules: {
      '@typescript-eslint/no-unused-expressions': 'off',
      'no-undef': 'off',
      'no-restricted-syntax': [
        'error',
        {
          selector: "Property[key.value=/^@earendil-works\\/pi-/][value.value=/^(\\*|latest)$/]",
          message: 'Pi SDK packages must be pinned to an exact version, never `*` or `latest`.',
        },
      ],
    },
  },
);
