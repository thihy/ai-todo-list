import type { RendererTodoListApi } from '@ai-todo/app-ui';

declare global {
  interface Window {
    readonly todoList: RendererTodoListApi;
  }
}

export {};
