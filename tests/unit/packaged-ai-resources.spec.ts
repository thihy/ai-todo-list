import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(resolve(path))).digest('hex').toUpperCase();
}

describe('packaged AI resources', () => {
  it('copies bundled search binaries and licenses beside app.asar', () => {
    const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as {
      build?: {
        extraResources?: Array<{ from?: string; to?: string }>;
      };
    };

    expect(pkg.build?.extraResources).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: 'resources/ai', to: 'ai' }),
      expect.objectContaining({ from: 'OPEN_SOURCE.md', to: 'licenses/OPEN_SOURCE.md' }),
      expect.objectContaining({ from: 'node_modules/@microsoft/mxc-sdk/bin/x64', to: 'ai/mxc/x64' }),
    ]));
    expect(existsSync(resolve('resources/ai/bin/fd.exe'))).toBe(true);
    expect(existsSync(resolve('resources/ai/bin/rg.exe'))).toBe(true);
    expect(existsSync(resolve('resources/ai/licenses/fd-MIT.txt'))).toBe(true);
    expect(existsSync(resolve('resources/ai/licenses/fd-APACHE-2.0.txt'))).toBe(true);
    expect(existsSync(resolve('resources/ai/licenses/ripgrep-MIT.txt'))).toBe(true);
    expect(existsSync(resolve('resources/ai/licenses/ripgrep-UNLICENSE.txt'))).toBe(true);
    expect(sha256('resources/ai/bin/fd.exe')).toBe('2FE8ED92C57E0D1B3A84B66CF69EC8FAC15330D0012147A64B4BE521BBDDFA83');
    expect(sha256('resources/ai/bin/rg.exe')).toBe('A286EA6F4D0D8C1C6C2234728CF2D96AFCF371C550086C11E1EA28730DCFB418');
  });
});
