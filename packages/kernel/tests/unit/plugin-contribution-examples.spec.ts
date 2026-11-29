import { afterEach, describe, expect, it } from 'vitest';
import {
  createApplicationRuntime,
  createRequestHandlerRegistry,
  registerContributions,
  type ApplicationRuntime,
  type Context,
} from '../../src/index.js';

type DemoHandlers = {
  'demo.echo': (value: string) => string;
};

function contributeDemoHandlers(ctx: Context) {
  const handlers = createRequestHandlerRegistry<DemoHandlers>();
  const dispose = registerContributions(ctx, handlers, [
    { id: 'demo.echo', value: value => `echo:${value}` },
  ], 'demo handlers');

  return { handlers, dispose };
}

const runtimes: ApplicationRuntime[] = [];

afterEach(async () => {
  for (const runtime of runtimes.splice(0).reverse()) await runtime.dispose();
});

describe('documented plugin contribution examples', () => {
  it('type-checks and disposes a main-process handler contribution', async () => {
    const runtime = await createApplicationRuntime();
    runtimes.push(runtime);

    const contribution = contributeDemoHandlers(runtime.ctx);

    expect(contribution.handlers.get('demo.echo')?.('hello')).toBe('echo:hello');
    await contribution.dispose();
    expect(contribution.handlers.has('demo.echo')).toBe(false);
  });
});
