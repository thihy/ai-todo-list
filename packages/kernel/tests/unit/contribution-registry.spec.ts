import { afterEach, describe, expect, it } from 'vitest';
import {
  createApplicationRuntime,
  createPushEventRegistry,
  createRequestHandlerRegistry,
  DuplicateContributionError,
  registerContributions,
  type ApplicationRuntime,
} from '../../src/index.js';

type TestHandlers = {
  'demo.echo': (value: string) => string;
  'demo.health': () => boolean;
};

type TestEvents = {
  'demo:changed': { value: string };
  'demo:ready': { ready: true };
};

const applicationRuntimes: ApplicationRuntime[] = [];

async function createHost(): Promise<ApplicationRuntime> {
  const runtime = await createApplicationRuntime();
  applicationRuntimes.push(runtime);
  return runtime;
}

afterEach(async () => {
  for (const runtime of applicationRuntimes.splice(0).reverse()) {
    await runtime.dispose();
  }
});

describe('contribution registries', () => {
  it('rolls back a colliding batch and leaves the previous handler intact', async () => {
    const handlers = createRequestHandlerRegistry<TestHandlers>();
    const original = (value: string) => `original:${value}`;
    const disposeOriginal = handlers.register('demo.echo', original);

    expect(() => handlers.registerMany([
      { id: 'demo.health', value: () => true },
      { id: 'demo.echo', value: value => `replacement:${value}` },
    ])).toThrow(DuplicateContributionError);

    expect(handlers.get('demo.echo')).toBe(original);
    expect(handlers.get('demo.health')).toBeUndefined();
    expect(handlers.activeIds()).toEqual(['demo.echo']);
    await disposeOriginal();
  });

  it('rejects duplicate ids inside one batch without committing any entry', () => {
    const events = createPushEventRegistry<TestEvents>();

    expect(() => events.registerMany([
      { id: 'demo:changed', value: { value: 'first' } },
      { id: 'demo:changed', value: { value: 'second' } },
    ])).toThrow(DuplicateContributionError);

    expect(events.activeEntries()).toEqual([]);
  });

  it('looks up only active contributions and disposes idempotently', async () => {
    const events = createPushEventRegistry<TestEvents>();
    const payload = { ready: true } as const;
    const dispose = events.register('demo:ready', payload);

    expect(events.has('demo:ready')).toBe(true);
    expect(events.get('demo:ready')).toBe(payload);

    await dispose();
    await dispose();

    expect(events.has('demo:ready')).toBe(false);
    expect(events.get('demo:ready')).toBeUndefined();
    expect(events.activeIds()).toEqual([]);
  });

  it('removes handler and event contributions when their fiber unloads', async () => {
    const host = await createHost();
    const handlers = createRequestHandlerRegistry<TestHandlers>();
    const events = createPushEventRegistry<TestEvents>();

    const fiber = host.ctx.plugin({
      name: 'contributor',
      apply(ctx) {
        registerContributions(ctx, handlers, [
          { id: 'demo.echo', value: value => value.toUpperCase() },
          { id: 'demo.health', value: () => true },
        ], 'test handlers');
        registerContributions(ctx, events, [
          { id: 'demo:changed', value: { value: 'ready' } },
        ], 'test events');
      },
    });
    await fiber;

    expect(handlers.activeIds()).toEqual(['demo.echo', 'demo.health']);
    expect(events.activeIds()).toEqual(['demo:changed']);

    await fiber.dispose();

    expect(handlers.activeIds()).toEqual([]);
    expect(events.activeIds()).toEqual([]);
  });

  it('keeps an existing contribution when plugin activation collides', async () => {
    const host = await createHost();
    const handlers = createRequestHandlerRegistry<TestHandlers>();
    const original = () => false;
    const disposeOriginal = handlers.register('demo.health', original);

    const fiber = host.ctx.plugin({
      name: 'colliding-contributor',
      apply(ctx) {
        registerContributions(ctx, handlers, [
          { id: 'demo.echo', value: value => value },
          { id: 'demo.health', value: () => true },
        ]);
      },
    });

    await expect(fiber).rejects.toThrow(DuplicateContributionError);
    expect(handlers.get('demo.health')).toBe(original);
    expect(handlers.get('demo.echo')).toBeUndefined();

    await fiber.dispose().catch(() => undefined);
    await disposeOriginal();
  });
});
