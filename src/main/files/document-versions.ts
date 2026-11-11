import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DocumentVersion, DocumentVersionContent } from '../../shared/document-versions';
import { assertDocumentName } from './documents';

function historyDirectory(taskDir: string, fileName: string): string {
  assertDocumentName(fileName);
  const key = createHash('sha256').update(fileName).digest('hex');
  return join(taskDir, '.versions', key);
}

/** Named snapshots are immutable local files and do not depend on Git. */
export class DocumentVersionStore {
  constructor(private resolveTaskDir: (todoId: string) => string) {}

  list(todoId: string, fileName: string): DocumentVersion[] {
    const dir = historyDirectory(this.resolveTaskDir(todoId), fileName);
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter(name => /^[a-f0-9-]{36}\.json$/.test(name))
      .map(name => {
        const { content: _content, ...metadata } = this.read(todoId, fileName, name.slice(0, -5));
        return metadata;
      })
      .sort((left, right) => right.createdAt - left.createdAt || right.id.localeCompare(left.id));
  }

  read(todoId: string, fileName: string, id: string): DocumentVersionContent {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('无效的版本编号');
    const dir = historyDirectory(this.resolveTaskDir(todoId), fileName);
    const value = JSON.parse(readFileSync(join(dir, id + '.json'), 'utf8')) as DocumentVersionContent;
    if (value.id !== id || typeof value.content !== 'string' || typeof value.name !== 'string' ||
        typeof value.description !== 'string' || !Number.isFinite(value.createdAt)) {
      throw new Error('版本文件损坏，无法读取');
    }
    return { ...value, fileName };
  }

  create(todoId: string, fileName: string, name: string, description: string, expectedContent?: string): DocumentVersion {
    if (typeof name !== 'string' || !name.trim()) throw new Error('请输入版本名称');
    if (typeof description !== 'string') throw new Error('版本说明格式不正确');
    const taskDir = this.resolveTaskDir(todoId);
    const dir = historyDirectory(taskDir, fileName);
    const content = readFileSync(join(taskDir, fileName), 'utf8');
    if (expectedContent !== undefined && content !== expectedContent) {
      throw new Error('文档内容已发生变化，请刷新后重新创建版本');
    }
    const metadata: DocumentVersion = {
      id: randomUUID(), name: name.trim(), description: description.trim(), createdAt: Date.now(), fileName,
    };
    mkdirSync(dir, { recursive: true });
    const temporary = join(dir, metadata.id + '.tmp');
    try {
      writeFileSync(temporary, JSON.stringify({ ...metadata, content }), { encoding: 'utf8', flag: 'wx' });
      renameSync(temporary, join(dir, metadata.id + '.json'));
    } finally {
      if (existsSync(temporary)) unlinkSync(temporary);
    }
    return metadata;
  }
}

/** Called as part of the document rename, with the caller rolling back on failure. */
export function renameVersionHistory(taskDir: string, from: string, to: string): void {
  if (from === to) return;
  const source = historyDirectory(taskDir, from);
  if (!existsSync(source)) return;
  const destination = historyDirectory(taskDir, to);
  if (existsSync(destination)) throw new Error('目标名称已有版本记录，请使用其他名称');
  renameSync(source, destination);
}
