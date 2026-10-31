import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('packaged AI resources', () => {
  it('copies the application persona beside app.asar', () => {
    const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as {
      build?: { extraResources?: Array<{ from?: string; to?: string }> };
    };

    expect(pkg.build?.extraResources).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: 'resources/ai', to: 'ai' }),
      expect.objectContaining({ from: 'node_modules/@microsoft/mxc-sdk/bin/x64', to: 'ai/mxc/x64' }),
    ]));
  });
});
