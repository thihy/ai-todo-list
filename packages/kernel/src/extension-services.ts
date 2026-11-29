import { APP_SERVICE_KEYS } from '@ai-todo/contracts';
import type { Context, Plugin } from '@deepseek-ai/cordis';

export class ExtensionServiceRegistry {
  private readonly entries = new Map<string, unknown>();

  register(id: string, value: unknown): () => void {
    if (!/^[a-z][a-z0-9]*(?:[-._][a-z0-9]+)*$/.test(id)) {
      throw new Error(`Invalid extension service id: ${id}`);
    }
    if (!value || (typeof value !== 'object' && typeof value !== 'function')) {
      throw new Error(`Extension service ${id} must be an object or function.`);
    }
    if (this.entries.has(id)) {
      throw new Error(`Extension service is already registered: ${id}`);
    }
    this.entries.set(id, value);

    let active = true;
    return () => {
      if (!active) return;
      active = false;
      if (this.entries.get(id) === value) this.entries.delete(id);
    };
  }

  get<T>(id: string): T | undefined {
    return this.entries.get(id) as T | undefined;
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  activeIds(): readonly string[] {
    return [...this.entries.keys()].sort();
  }
}

export function createExtensionServicePlugin(): Plugin<unknown> {
  return {
    name: 'extension-services',
    apply(ctx: Context) {
      ctx.provide(
        APP_SERVICE_KEYS.extensions,
        new ExtensionServiceRegistry(),
      );
    },
  };
}
