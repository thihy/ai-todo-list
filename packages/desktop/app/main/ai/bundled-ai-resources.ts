import { app } from 'electron';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export function bundledAIResourcePath(...segments: string[]): string {
  const root = app.isPackaged
    ? join(process.resourcesPath, 'ai')
    : join(app.getAppPath(), 'resources', 'ai');
  return join(root, ...segments);
}

export function readBundledSystemPrompt(): Promise<string> {
  return readFile(bundledAIResourcePath('system-prompt.md'), 'utf8');
}
