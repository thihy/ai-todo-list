// Splash control surface — written by the inline `<script>` block in
// src/renderer/index.html. Type declarations so main.tsx + the App bundle
// can call `window.__splash.{setPhase, showError, remove}` with full type
// safety.

import type { AppStartupPhase } from '@ai-todo/contracts';
import type { TodoListApi } from '../shared/todo-list-api';

export interface SplashApi {
  setPhase(phase: AppStartupPhase): void;
  showError(message: string, canReload?: boolean): void;
  remove(): void;
}

declare global {
  interface Window {
    __splash: SplashApi;
    /** dev 模式标记（preload 暴露）。`pnpm dev` / `pnpm preview` 为 true。 */
    __DEV__: boolean;
    /** Electron preload 暴露的完整兼容 API。 */
    readonly todoList: TodoListApi;
  }
}

export {};
