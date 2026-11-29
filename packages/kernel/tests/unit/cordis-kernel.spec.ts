import { afterEach, describe, expect, it } from 'vitest';
import {
  DuplicateApplicationContextError,
  createApplicationRuntime,
  type ApplicationRuntime,
} from '../../src/index.js';

const runtimes: ApplicationRuntime[] = [];

afterEach(async () => {
  for (const runtime of runtimes.splice(0)) {
    await runtime.dispose();
  }
});

describe('Cordis application kernel', () => {
  it('provides the kernel through its typed service key', async () => {
    const runtime = await createApplicationRuntime();
    runtimes.push(runtime);

    const kernel = runtime.ctx.get('app.kernel');
    expect(kernel).toMatchObject({
      instanceId: runtime.instanceId,
      cordisVersion: '4.1.0',
      phase: 'running',
    });
  });

  it('rejects a second active root context', async () => {
    const runtime = await createApplicationRuntime();
    runtimes.push(runtime);

    await expect(createApplicationRuntime()).rejects.toBeInstanceOf(
      DuplicateApplicationContextError,
    );
  });

  it('releases ownership after deterministic disposal', async () => {
    const first = await createApplicationRuntime();
    await first.dispose();

    const second = await createApplicationRuntime();
    runtimes.push(second);
    expect(second.ctx.get('app.kernel')?.phase).toBe('running');
  });
});
