import { stat } from 'node:fs/promises';
import { join } from 'node:path';

export async function collectPluginPackageDirectories(
  packageRoot,
  declaredDirectories = [],
  standardDirectories = ['skills'],
) {
  const directories = new Set(declaredDirectories);
  for (const directory of standardDirectories) {
    const info = await stat(join(packageRoot, directory)).catch(() => null);
    if (info?.isDirectory()) directories.add(directory);
  }
  return [...directories];
}
