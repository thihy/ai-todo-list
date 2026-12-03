import { existsSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import {
  createFindToolDefinition,
  createGrepToolDefinition,
} from '@earendil-works/pi-coding-agent';

function samePath(left: string, right: string): boolean {
  const normalizedLeft = resolve(left);
  const normalizedRight = resolve(right);
  return process.platform === 'win32'
    ? normalizedLeft.toLowerCase() === normalizedRight.toLowerCase()
    : normalizedLeft === normalizedRight;
}

export function bundledSearchBinDir(): string | undefined {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const candidates = [
    resourcesPath ? join(resourcesPath, 'ai', 'bin') : undefined,
    join(process.cwd(), 'resources', 'ai', 'bin'),
  ];
  return candidates.find((candidate): candidate is string => (
    !!candidate &&
    existsSync(join(candidate, 'fd.exe')) &&
    existsSync(join(candidate, 'rg.exe'))
  ));
}

/** Pi's native fd/ripgrep tools resolve through PATH. Keep this process-local. */
export function prependBundledSearchPath(): void {
  const directory = bundledSearchBinDir();
  if (!directory) return;
  const entries = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  process.env.PATH = [
    directory,
    ...entries.filter(entry => !samePath(entry, directory)),
  ].join(delimiter);
}

type SdkSearchTool =
  | ReturnType<typeof createFindToolDefinition>
  | ReturnType<typeof createGrepToolDefinition>;

/** Add the bundled tools to PATH, then use Pi's native search implementations. */
export function createSdkSearchTools(workspace: string): SdkSearchTool[] {
  prependBundledSearchPath();
  return [
    createFindToolDefinition(workspace),
    createGrepToolDefinition(workspace),
  ];
}
