import type { AppStartupSnapshot } from '@ai-todo/contracts';

export interface RendererHostResult<T> {
  readonly ok: boolean;
  readonly data?: T;
  readonly code?: string;
  readonly message?: string;
}

export interface RendererBridge {
  readonly app: {
    startupGet(): Promise<RendererHostResult<AppStartupSnapshot>>;
    rendererReady(): Promise<RendererHostResult<unknown>>;
  };
  on(event: 'app:startup', listener: (snapshot: AppStartupSnapshot) => void): () => void;
}

export type RendererStartupSnapshotResult =
  | { readonly ok: true; readonly snapshot: AppStartupSnapshot }
  | { readonly ok: false; readonly message: string };

export interface RendererStartupHost {
  readSnapshot(): Promise<RendererStartupSnapshotResult>;
  subscribe(listener: (snapshot: AppStartupSnapshot) => void): () => void;
  rendererReady(): Promise<RendererHostResult<unknown>>;
}

export interface RendererNavigationHost {
  current(): string;
  navigate(route: string): void;
  subscribe(listener: (hash: string) => void): () => void;
}

/**
 * The only renderer-facing host surface exposed to contributed UI.
 * It intentionally hides the raw contextBridge object and privileged modules.
 */
export interface RendererHostApi {
  readonly startup: RendererStartupHost;
  readonly navigation: RendererNavigationHost;
}

type NavigationWindow = Pick<Window, 'location' | 'addEventListener' | 'removeEventListener'>;

function normalizeRoute(route: string): string {
  if (route.startsWith('#')) return route;
  return `#/${route.replace(/^\/+/, '')}`;
}

export function createRendererHost(
  bridge: RendererBridge,
  view: NavigationWindow = window,
): RendererHostApi {
  return {
    startup: {
      async readSnapshot() {
        try {
          const result = await bridge.app.startupGet();
          if (result.ok && result.data) {
            return { ok: true, snapshot: result.data };
          }
          return {
            ok: false,
            message: result.message ?? 'Main process did not return startup state.',
          };
        } catch (error) {
          return {
            ok: false,
            message: error instanceof Error ? error.message : String(error),
          };
        }
      },
      subscribe(listener) {
        return bridge.on('app:startup', listener);
      },
      rendererReady() {
        return bridge.app.rendererReady();
      },
    },
    navigation: {
      current() {
        return view.location.hash;
      },
      navigate(route) {
        view.location.hash = normalizeRoute(route);
      },
      subscribe(listener) {
        const onHashChange = (): void => listener(view.location.hash);
        view.addEventListener('hashchange', onHashChange);
        return () => view.removeEventListener('hashchange', onHashChange);
      },
    },
  };
}
