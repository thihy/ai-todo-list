/**
 * Runtime-neutral request boundary for feature plugins.
 *
 * Electron owns the concrete event object and invoke bridge. Feature packages
 * declare the channel and behavior; the host validates the channel against its
 * protocol and binds the handler to the contributing plugin lifecycle.
 */
export interface AppIpcEvent {
  readonly sender: {
    readonly id: number;
    isDestroyed(): boolean;
  };
}

export interface AppIpcSuccess<T> {
  readonly ok: true;
  readonly data: T;
}

export interface AppIpcFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
}

export type AppIpcResult<T> = AppIpcSuccess<T> | AppIpcFailure;

/** Result shape transported by the renderer preload facade. */
export type RendererIpcResult<T = unknown> =
  | {
      readonly ok: true;
      readonly data: T;
      readonly code?: string;
      readonly message?: string;
    }
  | {
      readonly ok: false;
      readonly data?: undefined;
      readonly code?: string;
      readonly message?: string;
    };

export type AppIpcHandler = (
  event: AppIpcEvent,
  request: unknown,
) => AppIpcResult<unknown> | Promise<AppIpcResult<unknown>>;

export type AppIpcDisposer = () => void | Promise<void>;

export interface AppIpcService {
  register(channel: string, handler: AppIpcHandler): AppIpcDisposer;
  registerMany(
    entries: readonly {
      readonly channel: string;
      readonly handler: AppIpcHandler;
    }[],
  ): AppIpcDisposer;
  ok<T>(data: T): AppIpcSuccess<T>;
  fail(code: string, message: string): AppIpcFailure;
  activeChannels(): readonly string[];
}
