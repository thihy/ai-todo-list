import type { RendererTodoListApi } from './renderer-api.js';

declare global {
  interface Window {
    readonly todoList: RendererTodoListApi;
  }
}

export {};
