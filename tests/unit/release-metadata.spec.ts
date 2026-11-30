import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { APP_VERSION } from '../../packages/desktop/app/shared/constants';

interface PackageMetadata {
  version: string;
  build?: {
    nsis?: {
      deleteAppDataOnUninstall?: boolean;
    };
  };
}

describe('Windows release metadata', () => {
  const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as PackageMetadata;

  it('keeps the package and runtime versions aligned', () => {
    expect(pkg.version).toBe(APP_VERSION);
  });

  it('removes application data when the NSIS package is uninstalled', () => {
    expect(pkg.build?.nsis?.deleteAppDataOnUninstall).toBe(true);
  });
});
