import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const SLUG_MAX_CHARS = 20;
const UNTITLED_SLUG = 'untitled';

export const DEFAULT_NOTE_TITLE = '文档';
export const PROGRESS_FILE_NAME = 'progress.md';

export function slugify(title: string): string {
  const codepoints = Array.from(title.trim());
  const sliced: number[] = [];
  for (
    let index = 0;
    index < codepoints.length && sliced.length < SLUG_MAX_CHARS;
    index += 1
  ) {
    const codepoint = codepoints[index]!.codePointAt(0)!;
    if (codepoint >= 0xd800 && codepoint <= 0xdbff) {
      const next = codepoints[index + 1]?.codePointAt(0) ?? 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        sliced.push(codepoint, next);
        index += 1;
        continue;
      }
      continue;
    }
    sliced.push(codepoint);
  }

  const cleaned = String.fromCodePoint(...sliced)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^[.\s_]+|[.\s_]+$/g, '');

  const safe = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(cleaned)
    ? `${cleaned}_`
    : cleaned;
  return safe || UNTITLED_SLUG;
}

export function progressFile(taskDir: string): string {
  return join(taskDir, PROGRESS_FILE_NAME);
}

export function noteFile(taskDir: string, docTitle: string): string {
  return join(taskDir, `${slugify(docTitle)}.md`);
}

export function noteFileName(docTitle: string | null | undefined): string {
  const label = (docTitle ?? '').trim();
  return `${slugify(label || DEFAULT_NOTE_TITLE)}.md`;
}

export function allocateFileName(
  taskDir: string,
  base: string,
  taken: ReadonlySet<string>,
  selfFile?: string,
): string {
  const free = (name: string): boolean =>
    !taken.has(name) && (name === selfFile || !existsSync(join(taskDir, name)));
  if (free(base)) return base;
  const dot = base.lastIndexOf('.');
  const ext = dot > 0 ? base.slice(dot) : '';
  const stem = dot > 0 ? base.slice(0, dot) : base;
  for (let n = 1; n <= 9999; n++) {
    const candidate = `${stem}_${n}${ext}`;
    if (free(candidate)) return candidate;
  }
  return `${stem}_${Date.now()}${ext}`;
}

export function attachmentDir(taskDir: string): string {
  return join(taskDir, 'attachments');
}

export function attachmentFile(taskDir: string, uuidName: string): string {
  const dir = attachmentDir(taskDir);
  mkdirSync(dir, { recursive: true });
  return join(dir, uuidName);
}
