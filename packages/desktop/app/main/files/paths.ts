import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { slugify } from '@ai-todo/documents';

export { slugify };
export {
  DEFAULT_NOTE_TITLE,
  PROGRESS_FILE_NAME,
  allocateFileName,
  attachmentDir,
  attachmentFile,
  noteFile,
  noteFileName,
  progressFile,
} from '@ai-todo/documents';

export const SLUG_MAX_CHARS = 20;
export const UNTITLED_SLUG = 'untitled';

export function uniqueTodoDir(todosDir: string, slug: string, ulid: string): string {
  return join(todosDir, `${ulid.slice(0, 6)}-${slug}`);
}

export function todoDir(todosDir: string, title: string, ulid: string): string {
  const dir = uniqueTodoDir(todosDir, slugify(title ?? UNTITLED_SLUG), ulid);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function todoJsonPath(taskDir: string): string {
  return join(taskDir, 'todo.json');
}
