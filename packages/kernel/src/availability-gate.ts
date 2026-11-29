import type { Context, Fiber, Plugin } from '@deepseek-ai/cordis';

export interface AvailabilityGateOptions {
  readonly available: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
  readonly createPlugin: () => Plugin<unknown> | Promise<Plugin<unknown>>;
  readonly onError?: (error: Error) => void;
}

/**
 * Keep an optional capability in its own Cordis child fiber. Availability
 * changes atomically dispose the previous fiber before activating the next
 * one, and unloading the gate disposes any active child.
 */
export function createAvailabilityGatePlugin(
  name: string,
  options: AvailabilityGateOptions,
): Plugin<unknown> {
  return {
    name,
    apply(ctx: Context) {
      let activeFiber: Fiber | undefined;
      let generation = 0;
      let queue: Promise<void> = Promise.resolve();
      let active = true;

      const reconcile = (): Promise<void> => {
        const requested = ++generation;
        queue = queue.then(async () => {
          if (!active || requested !== generation) return;

          const previous = activeFiber;
          activeFiber = undefined;
          await previous?.dispose();

          if (!active || requested !== generation || !options.available()) {
            return;
          }

          const fiber = ctx.plugin(await options.createPlugin());
          try {
            await fiber;
          } catch (error) {
            await fiber.dispose().catch(() => undefined);
            throw error;
          }

          if (!active || requested !== generation || !options.available()) {
            await fiber.dispose();
            return;
          }
          activeFiber = fiber;
        }).catch((cause: unknown) => {
          options.onError?.(
            cause instanceof Error ? cause : new Error(String(cause)),
          );
        });
        return queue;
      };

      const unsubscribe = ctx.effect(
        () => options.subscribe(() => {
          void reconcile();
        }),
        `${name} availability subscription`,
      );
      void reconcile();

      return async () => {
        if (!active) return;
        active = false;
        generation++;
        await unsubscribe();
        await queue;
        const fiber = activeFiber;
        activeFiber = undefined;
        await fiber?.dispose();
      };
    },
  };
}
