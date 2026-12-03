import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { promisify } from 'node:util';
import {
  PRIORITIES,
  TODO_STATUSES,
  type SearchFacets,
  type SearchFilters,
  type SearchHit,
  type SearchResultKind,
  type TaskSearchResult,
  type InboxAttachment,
  type TodoLink,
} from '@ai-todo/contracts';
import { PROGRESS_FILE_NAME } from './task-paths.js';
import type { TaskMeta, TaskMetaStore } from './task-meta.js';

const execFileAsync = promisify(execFile);
const MARK_OPEN = '<mark>';
const MARK_CLOSE = '</mark>';
const SNIPPET_MAX = 160;
const VERSION_MARKER = '<!-- todo-list-versions';
const TEXT_EXTENSIONS = new Set(['.md', '.excalidraw', '.mindmap']);

export interface TaskSearchOptions {
  /** External, on-demand full-text scanner. No body text is kept in memory. */
  rgPath?: string;
}

interface ContentMatch {
  fileName: string;
  term: string;
}

interface MetadataMatch {
  score: number;
  titleHit: boolean;
  snippet: string | null;
}

interface DocumentNameMatch {
  fileName: string;
  term: string;
  score: number;
}

interface LinkMatch {
  link: TodoLink;
  score: number;
}

interface AttachmentMatch {
  attachment: InboxAttachment;
  fileName: string;
  score: number;
}

interface ScoredMatch {
  meta: TaskMeta;
  metadata: MetadataMatch | null;
  snippet: string;
  score: number;
  content?: ContentMatch;
  documents: DocumentNameMatch[];
  links: LinkMatch[];
  attachments: AttachmentMatch[];
  contentHit?: boolean;
  documentName?: string | null;
}

interface LegacyScoredMatch {
  meta: TaskMeta;
  snippet: string;
  score: number;
  contentHit: boolean;
  documentName: string | null;
}

export class TaskSearch {
  constructor(
    private readonly store: TaskMetaStore,
    private readonly options: TaskSearchOptions = {},
  ) {}

  query(
    query: string,
    limit = 50,
    { includeMetadata = false } = {},
  ): SearchHit[] {
    const terms = tokenize(query);
    if (!terms.length) return [];

    const hits: LegacyScoredMatch[] = [];
    for (const meta of this.store.all()) {
      if (meta.deletedAt !== null) continue;
      const metadata = this.matchMetadata(meta, terms, includeMetadata);
      const body = this.matchBody(meta, terms);
      const names = this.matchDocumentNames(meta, terms);
      const links = this.matchLinks(meta, terms);
      if (!metadata && !body && !names.length && !links.length) continue;

      const score = (metadata?.score ?? 0) + (body?.score ?? 0) +
        names.reduce((sum, item) => sum + item.score, 0) +
        links.reduce((sum, item) => sum + item.score, 0);
      hits.push({
        meta,
        snippet: body?.snippet ?? metadata?.snippet ?? this.titleSnippet(meta.title, terms),
        score,
        contentHit: Boolean(body),
        documentName: body?.fileName ?? names[0]?.fileName ?? null,
      });
    }

    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, Math.max(0, limit)).map((hit) => ({
      todo: this.todoOf(hit.meta),
      snippet: hit.snippet,
      score: hit.score,
      contentHit: hit.contentHit,
      documentName: hit.documentName,
      linkHit: false,
      linkName: null,
    }));
  }

  async search(
    query: string,
    limit = 50,
    {
      includeMetadata = true,
      filters = {},
    }: { includeMetadata?: boolean; filters?: SearchFilters } = {},
  ): Promise<TaskSearchResult> {
    const terms = tokenize(query);
    const contentMatches = terms.length
      ? await this.findContentMatches(terms)
      : new Map();

    const matches: ScoredMatch[] = [];
    if (terms.length) {
      for (const meta of this.store.all()) {
        if (meta.deletedAt !== null) continue;

        const metadata = this.matchMetadata(meta, terms, includeMetadata);
        const content = contentMatches.get(meta.id);
        const documents = this.matchDocumentNames(meta, terms);
        const links = this.matchLinks(meta, terms);
        const attachments = this.matchAttachments(meta, terms);
        if (!metadata && !content && !documents.length && !links.length && !attachments.length) {
          continue;
        }
        const bodyScore = content ? 3 : 0;
        const nameScore = documents.reduce((sum, item) => sum + item.score, 0);
        const linkScore = links.reduce((sum, item) => sum + item.score, 0);
        const attachmentScore = attachments.reduce((sum, item) => sum + item.score, 0);
        matches.push({
          meta,
          metadata,
          snippet: metadata?.snippet ?? '',
          score: (metadata?.score ?? 0) + bodyScore + nameScore + linkScore + attachmentScore,
          content,
          documents,
          links,
          attachments,
        });
      }
    }

    const facets = buildFacets(
      {
        scope: this.metasForFacet(matches, filters, 'scope'),
        status: this.metasForFacet(matches, filters, 'status'),
        priority: this.metasForFacet(matches, filters, 'priority'),
        tags: this.metasForFacet(matches, filters, 'tags'),
      },
      filters,
    );
    const filtered = matches.filter((match) => this.passesFilters(match.meta, filters));
    filtered.sort((a, b) => b.score - a.score || b.meta.updatedAt - a.meta.updatedAt);

    const paged = filtered.slice(0, Math.max(0, limit));
    const hits: SearchHit[] = [];
    for (const match of paged) {
      const todo = this.todoOf(match.meta);
      if (match.metadata) {
        hits.push({
          todo,
          snippet: match.metadata.snippet ?? '',
          score: match.metadata.score,
          kind: 'task',
          contentHit: false,
        });
      }

      const content = match.content
        ? await this.contentSnippet(match.meta, match.content)
        : null;
      const documentNames = new Set<string>();
      if (content) documentNames.add(content.fileName);
      for (const name of match.documents) documentNames.add(name.fileName);
      for (const fileName of documentNames) {
        const document = match.meta.documents.find((item) => item.fileName === fileName);
        hits.push({
          todo,
          snippet: content?.fileName === fileName ? content.snippet : '',
          score: content?.fileName === fileName ? content.score : 2,
          kind: 'document',
          sourceTitle: fileName,
          sourceSubtitle: document?.kind ?? null,
          contentHit: content?.fileName === fileName,
          documentName: fileName,
        });
      }

      for (const { link } of match.links) {
        const sourceTitle = link.title ?? link.appLink?.app.name ?? link.url;
        hits.push({
          todo,
          snippet: link.description ?? link.url,
          score: 4,
          kind: 'link',
          sourceTitle,
          sourceSubtitle: link.url,
          linkHit: true,
          linkId: link.id,
          linkName: sourceTitle,
          linkUrl: link.url,
          linkOpensApp: Boolean(link.appLink || link.directAppLink),
        });
      }

      for (const { attachment, fileName } of match.attachments) {
        hits.push({
          todo,
          snippet: '',
          score: 2,
          kind: 'attachment',
          sourceTitle: fileName,
          sourceSubtitle: attachment.mime,
          attachmentId: attachment.id,
          attachmentName: fileName,
        });
      }
    }

    const groupKinds: SearchResultKind[] = [
      'task',
      'document',
      'link',
      'attachment',
    ];
    const groups = groupKinds
      .map((kind) => ({
        kind,
        count: hits.filter((hit) => hit.kind === kind).length,
      }))
      .filter((group) => group.count > 0);

    return { hits, groups, facets, total: filtered.length };
  }

  private matchMetadata(
    meta: TaskMeta,
    terms: string[],
    includeMetadata: boolean,
  ): MetadataMatch | null {
    const lowerTitle = meta.title.toLowerCase();
    const lowerTags = meta.tags.map((tag) => tag.toLowerCase());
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

    let snippet: string | null = titleHit
      ? this.titleSnippet(meta.title, terms)
      : null;
    if (!snippet && includeMetadata) {
      for (const [key, value] of Object.entries(meta.metadata ?? {})) {
        const haystack = `${key}${value}`.toLowerCase();
        const term = terms.find((item) => haystack.includes(item));
        if (!term) continue;
        snippet = `${key}：${value.slice(0, 180)}`;
        score += 3;
        break;
      }
    }

    if (snippet) {
      return { score, titleHit, snippet };
    }

    return score > 0 ? { score, titleHit, snippet: null } : null;
  }

  private async findContentMatches(
    terms: string[],
  ): Promise<Map<string, ContentMatch>> {
    if (this.options.rgPath && existsSync(this.options.rgPath)) {
      return this.findWithRipgrep(terms);
    }
    return this.findWithFileScan(terms);
  }

  private async findWithRipgrep(
    terms: string[],
  ): Promise<Map<string, ContentMatch>> {
    const rgPath = this.options.rgPath;
    if (!rgPath) return this.findWithFileScan(terms);

    const args = [
      '--files-with-matches',
      '--ignore-case',
      '--fixed-strings',
      '--glob', '*.md',
      '--glob', '*.excalidraw',
      '--glob', '*.mindmap',
      '--glob', '!attachments/**',
      '--glob', '!thumbs/**',
    ];
    for (const term of terms.slice(0, 8)) args.push('-e', term);
    args.push('.');

    try {
      const { stdout } = await execFileAsync(rgPath, args, {
        cwd: this.store.todosDirPath(),
        timeout: 5_000,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
      });
      const taskByDir = new Map(
        this.store.all().flatMap((meta) => {
          const dir = this.store.dirOf(meta.id);
          return dir ? [[basename(dir), meta.id] as const] : [];
        }),
      );
      const matches = new Map<string, ContentMatch>();
      for (const line of stdout.split(/\r?\n/)) {
        const fileName = line.trim();
        if (!fileName) continue;
        const absoluteName = join(this.store.todosDirPath(), fileName);
        const relativeName = relative(this.store.todosDirPath(), absoluteName);
        const taskDirName = relativeName.split(/[\\/]/)[0];
        const todoId = taskByDir.get(taskDirName);
        if (todoId && !matches.has(todoId)) {
          matches.set(todoId, {
            fileName: basename(relativeName),
            term: terms[0] ?? '',
          });
        }
      }
      return matches;
    } catch (error) {
      // Exit code 1 means no matches. Other failures fall back to a bounded
      // file scan so search remains usable if the packaged scanner is odd.
      const code = (error as { code?: unknown }).code;
      if (code === 1 || code === '1') return new Map();
      return this.findWithFileScan(terms);
    }
  }

  private findWithFileScan(terms: string[]): Map<string, ContentMatch> {
    const matches = new Map<string, ContentMatch>();
    for (const meta of this.store.all()) {
      if (meta.deletedAt !== null || matches.has(meta.id)) continue;
      const dir = this.store.dirOf(meta.id);
      if (!dir) continue;
      for (const fileName of this.textDocuments(dir)) {
        const body = this.readDocumentBody(dir, fileName);
        const lower = body.toLowerCase();
        const term = terms.find((item) => lower.includes(item));
        if (term) {
          matches.set(meta.id, { fileName, term });
          break;
        }
      }
    }
    return matches;
  }

  private async contentSnippet(
    meta: TaskMeta,
    match: ContentMatch,
  ): Promise<{ snippet: string; score: number; fileName: string } | null> {
    if (!match.term) return null;
    const dir = this.store.dirOf(meta.id);
    if (!dir) return null;
    const body = this.readDocumentBody(dir, match.fileName);
    const lower = body.toLowerCase();
    const index = lower.indexOf(match.term.toLowerCase());
    if (index < 0) return null;
    return {
      snippet: buildSnippet(body, match.term, index),
      score: 3,
      fileName: match.fileName,
    };
  }

  private matchBody(
    meta: TaskMeta,
    terms: string[],
  ): { snippet: string; score: number; fileName: string } | null {
    const dir = this.store.dirOf(meta.id);
    if (!dir) return null;
    for (const fileName of this.textDocuments(dir)) {
      const body = this.readDocumentBody(dir, fileName);
      const lower = body.toLowerCase();
      for (const term of terms) {
        const index = lower.indexOf(term);
        if (index < 0) continue;
        return {
          snippet: buildSnippet(body, term, index),
          score: 3,
          fileName,
        };
      }
    }
    return null;
  }

  private matchDocumentNames(
    meta: TaskMeta,
    terms: string[],
  ): DocumentNameMatch[] {
    const matches: DocumentNameMatch[] = [];
    for (const document of meta.documents) {
      const lower = document.fileName.toLowerCase();
      const base = lower.replace(/\.[^.]+$/, '');
      const term = terms.find((item) => lower.includes(item) || base.includes(item));
      if (term) {
        matches.push({ fileName: document.fileName, term, score: 2 });
      }
    }
    return matches;
  }

  private matchLinks(meta: TaskMeta, terms: string[]): LinkMatch[] {
    return meta.links.flatMap((link) => {
      const haystack = [
        link.title,
        link.description,
        link.url,
        link.appLink?.app.name,
        link.appLink?.template.name,
        link.directAppLink?.name,
      ].filter(Boolean).join(' ').toLowerCase();
      const matched = terms.find((item) => haystack.includes(item));
      return matched ? [{ link, score: 4 }] : [];
    });
  }

  private matchAttachments(meta: TaskMeta, terms: string[]): AttachmentMatch[] {
    return meta.attachments.flatMap((attachment) => {
      const fileName = attachmentDisplayName(attachment.filePath);
      const lower = fileName.toLowerCase();
      const base = lower.replace(/\.[^.]+$/, '');
      const matched = terms.find((item) => lower.includes(item) || base.includes(item));
      return matched ? [{ attachment, fileName, score: 2 }] : [];
    });
  }

  private textDocuments(dir: string): string[] {
    try {
      return readdirSync(dir, { withFileTypes: true })
        .filter((file) => {
          if (!file.isFile() || file.name.startsWith('.')) return false;
          if (file.name === PROGRESS_FILE_NAME) return true;
          const lower = file.name.toLowerCase();
          return [...TEXT_EXTENSIONS].some((extension) => lower.endsWith(extension));
        })
        .map((file) => file.name);
    } catch {
      return [];
    }
  }

  private readDocumentBody(dir: string, fileName: string): string {
    const path = join(dir, fileName);
    if (!existsSync(path)) return '';
    try {
      const content = readFileSync(path, 'utf8');
      const lower = fileName.toLowerCase();
      if (lower.endsWith('.md')) return stripMarkdownVersionBlock(content);
      if (lower.endsWith('.excalidraw') || lower.endsWith('.mindmap')) {
        return extractJsonText(content);
      }
      return content;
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

  private passesFilters(meta: TaskMeta, filters: SearchFilters): boolean {
    const scope = filters.scope ?? 'all';
    const archived = meta.archivedAt !== null;
    if (scope === 'active' && archived) return false;
    if (scope === 'archived' && !archived) return false;
    if (filters.status?.length && !filters.status.includes(meta.status)) return false;
    if (filters.priority?.length && !filters.priority.includes(meta.priority)) return false;
    if (filters.tags?.length && !filters.tags.some((tag) => meta.tags.includes(tag))) {
      return false;
    }
    return true;
  }

  private metasForFacet(
    matches: readonly ScoredMatch[],
    filters: SearchFilters,
    facet: 'scope' | 'status' | 'priority' | 'tags',
  ): TaskMeta[] {
    const facetFilters = { ...filters };
    if (facet === 'scope') facetFilters.scope = 'all';
    if (facet === 'status') facetFilters.status = [];
    if (facet === 'priority') facetFilters.priority = [];
    if (facet === 'tags') facetFilters.tags = [];
    return matches
      .filter((match) => this.passesFilters(match.meta, facetFilters))
      .map((match) => match.meta);
  }

  private todoOf(meta: TaskMeta): SearchHit['todo'] {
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

function buildFacets(
  metas: {
    scope: readonly TaskMeta[];
    status: readonly TaskMeta[];
    priority: readonly TaskMeta[];
    tags: readonly TaskMeta[];
  },
  filters: SearchFilters,
): SearchFacets {
  const status = countBy(metas.status, (meta) => [meta.status]);
  const priority = countBy(metas.priority, (meta) => [meta.priority]);
  const tags = countBy(metas.tags, (meta) => meta.tags);
  const active = metas.scope.filter((meta) => meta.archivedAt === null).length;
  const archived = metas.scope.length - active;
  const tagValues = new Set([...tags.keys(), ...(filters.tags ?? [])]);

  return {
    status: TODO_STATUSES.map((value) => ({
      value,
      count: status.get(value) ?? 0,
    })),
    priority: PRIORITIES.map((value) => ({
      value,
      count: priority.get(value) ?? 0,
    })),
    tags: [...tagValues]
      .map((value) => ({ value, count: tags.get(value) ?? 0 }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
      .slice(0, 50),
    scope: [
      { value: 'active', count: active },
      { value: 'archived', count: archived },
      { value: 'all', count: metas.scope.length },
    ],
  };
}

function countBy<T extends string>(
  metas: readonly TaskMeta[],
  values: (meta: TaskMeta) => readonly string[],
): Map<T, number> {
  const counts = new Map<T, number>();
  for (const meta of metas) {
    for (const value of values(meta)) {
      counts.set(value as T, (counts.get(value as T) ?? 0) + 1);
    }
  }
  return counts;
}

function tokenize(query: string): string[] {
  return query
    .replace(/[^\p{L}\p{N}_\s-]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
}

function attachmentDisplayName(filePath: string): string {
  let fileName = basename(filePath);
  const separator = fileName.indexOf('-');
  if (separator === 26) fileName = fileName.slice(separator + 1);
  if (fileName.toLowerCase().endsWith('.bin')) {
    const withoutBinarySuffix = fileName.slice(0, -4);
    if (/\.[a-z0-9]{1,10}$/i.test(withoutBinarySuffix)) {
      fileName = withoutBinarySuffix;
    }
  }
  return fileName;
}

function buildSnippet(body: string, term: string, index: number): string {
  const start = Math.max(0, index - 40);
  const end = Math.min(body.length, index + term.length + 140);
  let snippet = body.slice(start, end);
  if (start > 0) snippet = `…${snippet}`;
  if (end < body.length) snippet = `${snippet}…`;
  if (snippet.length > SNIPPET_MAX) snippet = `${snippet.slice(0, SNIPPET_MAX)}…`;

  const lower = snippet.toLowerCase();
  const at = lower.indexOf(term.toLowerCase());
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

function extractJsonText(content: string): string {
  const values: string[] = [];
  const ignoredKeys = new Set([
    'id',
    'type',
    'version',
    'versionNonce',
    'updated',
    'seed',
    'parentId',
    'rootId',
    'uid',
  ]);

  const visit = (value: unknown, key: string, depth: number): void => {
    if (depth > 16 || values.length > 5_000) return;
    if (typeof value === 'string') {
      if (!ignoredKeys.has(key) && value.length < 2_000) values.push(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item, key, depth + 1);
      return;
    }
    if (value && typeof value === 'object') {
      for (const [childKey, childValue] of Object.entries(value)) {
        visit(childValue, childKey, depth + 1);
      }
    }
  };

  try {
    visit(JSON.parse(content), '', 0);
  } catch {
    return content;
  }
  return values.join('\n');
}
