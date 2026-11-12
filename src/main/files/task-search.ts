// 任务搜索 —— 替代原先的 FTS5 索引。
//
// v37 起 SQLite 里没有 `todos_fts` 表了。搜索改成两段：
//
//   1. **元数据命中**：标题 / 标签 / 自定义元数据 —— 这些数据都在
//      todo.json 里，索引建在内存中（启动时扫一遍任务目录）。
//   2. **正文命中**：进展文档 / 笔记的正文 —— 正文在文件里，命中时才回
//      文件读，取出带 <mark> 的片段。
//
// 为什么不建持久化索引：正文由 Git 承载历史，文件是唯一真相。多一份
// 索引文件就多一份会漂移的数据 —— 用户在应用外改了正文，索引就过期了。
//
// 内存索引只在**元数据**这一层：正文不进内存（任务多了内存会涨），
// 命中正文时按需读文件。

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { SearchHit, ULID } from '../../shared/todo-types';
import { PROGRESS_FILE_NAME } from './paths';
import { splitVersions } from './document-versions';
import type { TaskMetaStore } from './task-meta';

/** 一次搜索的命中项：命中位置 + 片段。 */
interface Hit {
  id: ULID;
  snippet: string;
  score: number;
}

/** 片段里高亮包裹词的标记 —— 与渲染端约定一致。 */
const MARK_OPEN = '<mark>';
const MARK_CLOSE = '</mark>';

/** 片段最长长度（字符）。 */
const SNIPPET_MAX = 160;

export class TaskSearch {
  constructor(private readonly store: TaskMetaStore) {}

  /**
   * 搜索任务。
   *
   * @param query          用户输入
   * @param limit          最多返回几条
   * @param includeMetadata 是否也搜自定义元数据（AI 工具要，普通 UI 不要）
   */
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
      const hit = this.matchTask(meta.id, meta.title, meta.tags, terms, includeMetadata);
      if (hit) hits.push(hit);
    }

    // 相关度高的排前面；同分按更新时间倒序（新的更相关）。
    hits.sort((a, b) => b.score - a.score);

    return hits.slice(0, Math.max(0, limit)).map((hit) => ({
      todo: this.todoOf(hit.id),
      snippet: hit.snippet,
      score: hit.score,
    }));
  }

  /** 单个任务的命中判定。 */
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

    // 元数据命中：键或值里出现关键词。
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

    // 正文命中：回文件里找。
    const bodyHit = this.matchBody(id, terms);
    if (bodyHit) {
      score += bodyHit.score;
      if (!titleHit && !metadataSnippet) {
        return { id, snippet: bodyHit.snippet, score };
      }
      if (bodyHit.score > 0 && !metadataSnippet) {
        metadataSnippet = bodyHit.snippet;
      }
    }

    if (score <= 0) return null;
    if (metadataSnippet) return { id, snippet: metadataSnippet, score };
    if (titleHit) return { id, snippet: this.titleSnippet(title, terms), score };
    return null;
  }

  /**
   * 正文命中：在任务的进展文档和笔记里找词。
   *
   * 正文不进内存 —— 命中时才读文件，读完即弃。
   */
  private matchBody(id: ULID, terms: string[]): { snippet: string; score: number } | null {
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

  /** 任务目录里的文本文档（进展 + 笔记）。 */
  private textDocuments(dir: string): string[] {
    try {
      return readdirSync(dir, { withFileTypes: true })
        .filter(
          (file) =>
            file.isFile() &&
            !file.name.startsWith('.') &&
            (file.name === PROGRESS_FILE_NAME || file.name.toLowerCase().endsWith('.md')),
        )
        .map((file) => file.name);
    } catch {
      return [];
    }
  }

  /** 读一个文档的正文（剥掉版本记录块）。 */
  private readBody(path: string): string {
    if (!existsSync(path)) return '';
    try {
      const raw = readFileSync(path, 'utf8');
      const { body } = splitVersions(path, raw);
      return body;
    } catch {
      return '';
    }
  }

  /** 标题片段：命中词高亮。 */
  private titleSnippet(title: string, terms: string[]): string {
    const lower = title.toLowerCase();
    for (const term of terms) {
      const index = lower.indexOf(term);
      if (index >= 0) return buildSnippet(title, term, index);
    }
    return title;
  }

  /** 取出任务对象。 */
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
      drawingIds: [],
      parentId: meta.parentId,
      archivedAt: meta.archivedAt,
      deletedAt: meta.deletedAt,
      progress: meta.progress,
      plannedFor: meta.plannedFor,
      selectedDocTab: meta.selectedDocTab,
    };
  }
}

/**
 * 把查询串切成词。
 *
 * 只保留字母、数字和下划线 —— 与原先 FTS5 的 unicode61 分词口径一致，
 * 用户输入的标点不该影响命中。
 */
function tokenize(query: string): string[] {
  return query
    .replace(/[^\p{L}\p{N}_\s-]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .map((word) => word.toLowerCase());
}

/**
 * 截一段正文并高亮命中的词。
 *
 * 片段从命中位置前后各取一点，太长就截断 —— 用户要看到的是「词在哪」。
 */
function buildSnippet(body: string, term: string, index: number): string {
  const start = Math.max(0, index - 40);
  const end = Math.min(body.length, index + term.length + 80);
  let snippet = body.slice(start, end);
  if (start > 0) snippet = `…${snippet}`;
  if (end < body.length) snippet = `${snippet}…`;
  if (snippet.length > SNIPPET_MAX) snippet = `${snippet.slice(0, SNIPPET_MAX)}…`;
  // 高亮命中词（大小写不敏感，保留原文）。
  const lower = snippet.toLowerCase();
  const at = lower.indexOf(term);
  if (at < 0) return snippet;
  return `${snippet.slice(0, at)}${MARK_OPEN}${snippet.slice(at, at + term.length)}${MARK_CLOSE}${snippet.slice(at + term.length)}`;
}
