import { useEffect, useSyncExternalStore } from 'react';
import type {
  RendererDocumentPluginStatus,
  RendererIpcResult,
} from '@ai-todo/contracts';

export interface DocumentPluginPendingAction {
  readonly action: 'install' | 'remove';
  readonly id: string;
}

export interface DocumentPluginControllerState {
  readonly status: RendererDocumentPluginStatus | null;
  readonly generation: number;
  readonly loading: boolean;
  readonly pending: DocumentPluginPendingAction | null;
  readonly error: string | null;
}

export interface DocumentPluginController
extends DocumentPluginControllerState {
  isAvailable(id: string): boolean;
  refresh(): Promise<RendererIpcResult<RendererDocumentPluginStatus>>;
  install(id: string): Promise<RendererIpcResult<RendererDocumentPluginStatus>>;
  remove(id: string): Promise<RendererIpcResult<RendererDocumentPluginStatus>>;
}

interface InternalState extends DocumentPluginControllerState {
  readonly refreshPromise?: Promise<
    RendererIpcResult<RendererDocumentPluginStatus>
  >;
}

let state: InternalState = {
  status: null,
  generation: 0,
  loading: false,
  pending: null,
  error: null,
};
const listeners = new Set<() => void>();

function publish(next: InternalState): void {
  state = next;
  for (const listener of listeners) listener();
}

function statusSignature(
  status: RendererDocumentPluginStatus | null,
): string {
  return status ? JSON.stringify(status) : '';
}

function publishStatus(
  status: RendererDocumentPluginStatus,
  pending: DocumentPluginPendingAction | null,
): void {
  const changed = statusSignature(state.status) !== statusSignature(status);
  publish({
    status,
    generation: state.generation + (changed ? 1 : 0),
    loading: false,
    pending,
    error: null,
  });
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export function documentPluginAvailable(
  status: RendererDocumentPluginStatus | null,
  id: string,
): boolean {
  if (!status) return false;
  if (!status.managed) return true;
  return status.editors[id] === true;
}

export function refreshDocumentPlugins():
Promise<RendererIpcResult<RendererDocumentPluginStatus>> {
  if (state.refreshPromise) return state.refreshPromise;
  if (typeof window === 'undefined' || !window.todoList?.app?.documentPlugins) {
    const unavailable = {
      ok: false as const,
      code: 'document_plugins_unavailable',
      message: '当前渲染器不支持文档插件。',
    };
    publish({
      ...state,
      loading: false,
      error: unavailable.message,
    });
    return Promise.resolve(unavailable);
  }

  const request = window.todoList.app.documentPlugins({ action: 'status' })
    .then(result => {
      if (result.ok) publishStatus(result.data, state.pending);
      else publish({ ...state, loading: false, error: result.message ?? '无法读取文档插件状态' });
      return result;
    })
    .catch(cause => {
      const message = messageOf(cause);
      const failed = {
        ok: false as const,
        code: 'document_plugins_unavailable',
        message,
      };
      publish({ ...state, loading: false, error: message });
      return failed;
    })
    .finally(() => {
      if (state.refreshPromise === request) {
        publish({ ...state, refreshPromise: undefined });
      }
    });
  publish({ ...state, loading: true, error: null, refreshPromise: request });
  return request;
}

async function mutate(
  action: 'install' | 'remove',
  id: string,
): Promise<RendererIpcResult<RendererDocumentPluginStatus>> {
  if (typeof window === 'undefined' || !window.todoList?.app?.documentPlugins) {
    return {
      ok: false,
      code: 'document_plugins_unavailable',
      message: '当前渲染器不支持文档插件。',
    };
  }
  const pending = { action, id } as const;
  publish({ ...state, pending, error: null });
  try {
    const result = await window.todoList.app.documentPlugins({ action, id });
    if (result.ok) publishStatus(result.data, null);
    else publish({
      ...state,
      loading: false,
      pending: null,
      error: result.message ?? '文档插件操作失败',
    });
    return result;
  } catch (cause) {
    const message = messageOf(cause);
    publish({
      ...state,
      loading: false,
      pending: null,
      error: message,
    });
    return {
      ok: false,
      code: 'document_plugin_operation_failed',
      message,
    };
  }
}

export function useDocumentPluginController(): DocumentPluginController {
  const snapshot = useSyncExternalStore(
    listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => state,
  );

  useEffect(() => {
    void refreshDocumentPlugins();
  }, []);

  return {
    status: snapshot.status,
    generation: snapshot.generation,
    loading: snapshot.loading,
    pending: snapshot.pending,
    error: snapshot.error,
    isAvailable: id => documentPluginAvailable(snapshot.status, id),
    refresh: refreshDocumentPlugins,
    install: id => mutate('install', id),
    remove: id => mutate('remove', id),
  };
}
