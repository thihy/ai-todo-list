import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { SearchHit, ULID } from '@ai-todo/contracts';
import { PROGRESS_FILE_NAME } from './task-paths.js';
import type { TaskMetaStore } from './task-meta.js';

interface Hit {
  id: ULID;
  snippet: string;
  score: number;
}

const MARK_OPEN = '<mark>';
const MARK_CLOSE = '</mark>';
const SNIPPET_MAX = 160;
const VERSION_MARKER = '<!-- todo-list-versions';

export class TaskSearch {
  constructor(private readonly store: TaskMetaStore) {}

  query(
    query: string,
    limit = 50,
    { includeMetadata = false } = {},
  ): SearchHit[] {
    const terms = tokenize(query);
    if (!terms.length) return [];

    const hits: Hit[] = [];
    for (const meta of this.store.all()) {
      if (meta.deletedAt !== null) continue;
      const hit = this.matchTask(
        meta.id,
        meta.title,
        meta.tags,
        terms,
        includeMetadata,
      );
      if (hit) hits.push(hit);
    }

    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, Math.max(0, limit)).map((hit) => ({
      todo: this.todoOf(hit.id),
      snippet: hit.snippet,
      score: hit.score,
    }));
  }

  private matchTask(
    id: ULID,
    title: string,
    tags: string[],
    terms: string[],
    includeMetadata: boolean,
  ): Hit | null {
    const lowerTitle = title.toLowerCase();
    const lowerTags = tags.map((tag) => tag.toLowerCase());

    let score = 0;
    let titleHit = false;
    for (const term of terms) {
      if (lowerTitle.includes(term)) {
        score += 10;
        titleHit = true;
      } else if (lowerTags.some((tag) => tag.includes(term))) {
        score += 5;
      }
    }

    let metadataSnippet: string | null = null;
    if (includeMetadata && score === 0) {
      const meta = this.store.read(id);
      for (const [key, value] of Object.entries(meta.metadata ?? {})) {
        const haystack = `${key}${value}`.toLowerCase();
        if (terms.some((term) => haystack.includes(term))) {
          metadataSnippet = `${key}：${value.slice(0, 180)}`;
          score += 3;
          break;
        }
      }
    }

    const bodyHit = this.matchBody(id, terms);
    if (bodyHit) {
      score += bodyHit.score;
      if (!titleHit && !metadataSnippet) {
        return { id, snippet: bodyHit.snippet, score };
      }
      if (bodyHit.score > 0 && !metadataSnippet) metadataSnippet = bodyHit.snippet;
    }

    if (score <= 0) return null;
    if (metadataSnippet) return { id, snippet: metadataSnippet, score };
    if (titleHit) return { id, snippet: this.titleSnippet(title, terms), score };
    return null;
  }

  private matchBody(
    id: ULID,
    terms: string[],
  ): { snippet: string; score: number } | null {
    const dir = this.store.dirOf(id);
    if (!dir) return null;
    for (const fileName of this.textDocuments(dir)) {
      const body = this.readBody(join(dir, fileName));
      if (!body) continue;
      const lower = body.toLowerCase();
      for (const term of terms) {
        const index = lower.indexOf(term);
        if (index < 0) continue;
        return { snippet: buildSnippet(body, term, index), score: 3 };
      }
    }
    return null;
  }

  private textDocuments(dir: string): string[] {
    try {
      return readdirSync(dir, { withFileTypes: true })
        .filter(
          (file) =>
            file.isFile() &&
            !file.name.startsWith('.') &&
            (file.name === PROGRESS_FILE_NAME ||
              file.name.toLowerCase().endsWith('.md')),
        )
        .map((file) => file.name);
    } catch {
      return [];
    }
  }

  private readBody(path: string): string {
    if (!existsSync(path)) return '';
    try {
      return stripMarkdownVersionBlock(readFileSync(path, 'utf8'));
    } catch {
      return '';
    }
  }

  private titleSnippet(title: string, terms: string[]): string {
    const lower = title.toLowerCase();
    for (const term of terms) {
      const index = lower.indexOf(term);
      if (index >= 0) return buildSnippet(title, term, index);
    }
    return title;
  }

  private todoOf(id: ULID): SearchHit['todo'] {
    const meta = this.store.read(id);
    return {
      ...(meta.kind === 'group' ? { kind: meta.kind } : {}),
      metadata: meta.metadata ?? {},
      id: meta.id,
      title: meta.title,
      status: meta.status,
      priority: meta.priority,
      dueAt: meta.dueAt,
      bodyPath: 'progress.md',
      createdAt: meta.createdAt,
      updatedAt: meta.updatedAt,
      doneAt: meta.doneAt,
      cancelledAt: meta.cancelledAt,
      tags: [...meta.tags],
      attachmentIds: meta.attachments.map((item) => item.id),
      documentCounts: {},
      parentId: meta.parentId,
      displayOrder: meta.displayOrder,
      archivedAt: meta.archivedAt,
      deletedAt: meta.deletedAt,
      progress: meta.progress,
      plannedFor: meta.plannedFor,
      selectedDocTab: meta.selectedDocTab,
    };
  }
}

function tokenize(query: string): string[] {
  return query
    .replace(/[^\p{L}\p{N}_\s-]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .map((word) => word.toLowerCase());
}

function buildSnippet(body: string, term: string, index: number): string {
  const start = Math.max(0, index - 40);
  const end = Math.min(body.length, index + term.length + 80);
  let snippet = body.slice(start, end);
  if (start > 0) snippet = `…${snippet}`;
  if (end < body.length) snippet = `${snippet}…`;
  if (snippet.length > SNIPPET_MAX) snippet = `${snippet.slice(0, SNIPPET_MAX)}…`;
  const lower = snippet.toLowerCase();
  const at = lower.indexOf(term);
  if (at < 0) return snippet;
  return `${snippet.slice(0, at)}${MARK_OPEN}${snippet.slice(
    at,
    at + term.length,
  )}${MARK_CLOSE}${snippet.slice(at + term.length)}`;
}

function stripMarkdownVersionBlock(content: string): string {
  const index = content.lastIndexOf(VERSION_MARKER);
  if (index < 0) return content;
  const end = content.indexOf('-->', index + VERSION_MARKER.length);
  if (end < 0 || content.slice(end + 3).trim() !== '') return content;
  const lines = content.slice(index + VERSION_MARKER.length, end).split('\n');
  for (const line of lines) {
    if (!line.trim()) continue;
    const match = /^(\d+) \| (\S+) \| (.*)$/.exec(line);
    if (!match || !Number.isFinite(Date.parse(match[2]!))) return content;
  }
  return content.slice(0, index).replace(/\n$/, '');
}
