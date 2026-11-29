import { join } from 'node:path';

export const SLUG_MAX_CHARS = 20;
export const UNTITLED_SLUG = 'untitled';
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

export function todoJsonPath(taskDir: string): string {
  return join(taskDir, 'todo.json');
}
