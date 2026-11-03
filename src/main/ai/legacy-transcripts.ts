import { readdir, readFile, lstat, realpath, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import * as zlib from 'node:zlib';
import type { Message, TextContent, ImageContent, Api } from '@earendil-works/pi-ai';
import { foldHistory, type AIRawEvent } from './runtime';
import type { ImageAttachmentRef } from '../../shared/ai-content';
import { decodeUserMessage } from '../../shared/task-creation';
import { COMPACTION_NOTICE_ENTRY } from '../../shared/ai-compaction';

export interface LegacyTranscript {
  source: string; digest: string; version: number; createdAt: number; events: AIRawEvent[];
}
const MAX_BYTES = 128 * 1024 * 1024;
function expandRecords(records: Array<Record<string, unknown>>, version: number): AIRawEvent[] {
  const events: Array<Record<string, unknown>> = [];
  for (const row of records) {
    if (version < 2 && ['text-chunks', 'reasoning-chunks', 'tool-call-chunks'].includes(String(row.type))) {
      const data = row.data as Record<string, unknown>;
      const parts = data?.[row.type === 'tool-call-chunks' ? 'args' : 'texts'];
      const gaps = data?.dt;
      if (!Array.isArray(parts) || !parts.length || parts.some(value => typeof value !== 'string') || !Array.isArray(gaps) || gaps.length !== parts.length - 1
        || gaps.some(value => !Number.isSafeInteger(value)) || !Number.isSafeInteger(row.seq0) || !Number.isSafeInteger(row.time0)) throw new Error('历史压缩事件记录无效；原日志已保留。');
      let time = row.time0 as number;
      for (let index = 0; index < parts.length; index++) {
        if (index) time += gaps[index - 1] as number;
        const chunk = row.type === 'tool-call-chunks'
          ? { type: 'tool-call-delta', index: data.index, id: data.id, name: data.name, argumentsDelta: parts[index] }
          : { type: row.type === 'text-chunks' ? 'text-delta' : 'reasoning-delta', index: data.index, text: parts[index] };
        events.push({ type: 'assistant/chunk', seq: (row.seq0 as number) + index, time, data: { turn: data.turn, step: data.step, chunk } });
        if (events.length > 250000) throw new Error('历史会话事件过多；原日志已保留。');
      }
    } else events.push(row);
    if (events.length > 250000) throw new Error('历史会话事件过多；原日志已保留。');
  }
  if (events.some((event, index) => !event || typeof event.type !== 'string' || event.seq !== index)) throw new Error('历史会话事件不连续或无效；原日志已保留。');
  return events as unknown as AIRawEvent[];
}

/** Only the former on-disk data contract is read; no former package is loaded. */
export class LegacyTranscriptStore {
  constructor(private root: string) {}
  private segment(id: string): string {
    if (!id) throw new Error('Empty conversation id');
    return id.split('').map(char => /[A-Za-z0-9._-]/.test(char) && id !== '.' && id !== '..' ? char : `~${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`).join('');
  }
  async directories(id: string): Promise<string[]> {
    let projects;
    try { projects = await readdir(this.root, { withFileTypes: true }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
    const root = await realpath(this.root), result: string[] = [];
    for (const project of projects) {
      if (!project.isDirectory() || project.isSymbolicLink()) continue;
      const path = join(root, project.name, this.segment(id));
      try {
        const info = await lstat(path);
        if (!info.isDirectory() || info.isSymbolicLink()) continue;
        const actual = await realpath(path);
        if (!resolve(actual).toLowerCase().startsWith(`${resolve(root)}${sep}`.toLowerCase())) throw new Error('Invalid historical session path');
        result.push(path);
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    return result;
  }
  async ids(): Promise<string[]> {
    let projects;
    try { projects = await readdir(this.root, { withFileTypes: true }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
    const ids = new Set<string>();
    for (const project of projects) {
      if (!project.isDirectory() || project.isSymbolicLink()) continue;
      for (const directory of await readdir(join(this.root, project.name), { withFileTypes: true })) {
        if (!directory.isDirectory() || directory.isSymbolicLink()) continue;
        const id = directory.name.replace(/~([0-9A-F]{4})/g, (_value, hex: string) => String.fromCharCode(parseInt(hex, 16)));
        if (id && this.segment(id) === directory.name) ids.add(id);
      }
    }
    return [...ids];
  }
  async load(id: string): Promise<LegacyTranscript | undefined> {
    const candidates: Array<{ path: string; version: number; modified: number }> = [];
    for (const dir of await this.directories(id)) {
      const files = await readdir(dir, { withFileTypes: true });
      const generations = files.filter(file => file.isFile() && !file.isSymbolicLink()).flatMap(file => {
        const match = /^session(?:\.v([1-9][0-9]*))?\.jsonl(?:\.zstd)?$/.exec(file.name);
        return match ? [{ path: join(dir, file.name), version: Number(match[1] ?? 0) }] : [];
      });
      const newest = Math.max(...generations.map(value => value.version));
      for (const value of generations.filter(value => value.version === newest)) candidates.push({ ...value, modified: (await stat(value.path)).mtimeMs });
    }
    candidates.sort((a, b) => b.modified - a.modified || b.version - a.version);
    const selected = candidates[0]; if (!selected) return undefined;
    if (selected.version > 3) throw new Error('历史会话使用了更新的日志格式，无法安全导入；原日志已保留。');
    const before = await stat(selected.path);
    if (before.size > MAX_BYTES) throw new Error('历史会话日志过大，无法安全导入；原日志已保留。');
    const bytes = await readFile(selected.path);
    let plaintext: Uint8Array = bytes;
    if (selected.path.endsWith('.zstd')) {
      interface Frame { buffer: Buffer; engine: { bytesWritten: number } }
      const decompress = (zlib as unknown as { zstdDecompress?: (input: Uint8Array, options: { maxOutputLength: number; info: true }, callback: (error: Error | null, output: Frame) => void) => void }).zstdDecompress;
      if (!decompress) throw new Error('当前 Node 版本不能解压历史会话；原日志已保留。');
      const chunks: Buffer[] = []; let offset = 0, size = 0;
      // Node stops after one frame. bytesWritten identifies its consumed input,
      // allowing concatenated append batches without a separate format runtime.
      while (offset < bytes.length) {
        if (size >= MAX_BYTES) throw new Error('历史会话日志解压后过大；原日志已保留。');
        const frame = await new Promise<Frame>((accept, reject) => decompress(bytes.subarray(offset), { maxOutputLength: MAX_BYTES - size, info: true }, (error, value) => error ? reject(error) : accept(value)));
        const consumed = frame.engine.bytesWritten;
        if (!Number.isSafeInteger(consumed) || consumed <= 0 || consumed > bytes.length - offset) throw new Error('历史压缩日志帧边界无效；原日志已保留。');
        chunks.push(frame.buffer); size += frame.buffer.length; offset += consumed;
        if (size > MAX_BYTES) throw new Error('历史会话日志解压后过大；原日志已保留。');
      }
      plaintext = Buffer.concat(chunks, size);
    }
    const after = await stat(selected.path);
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error('历史会话日志正在变化，请稍后重试。');
    const lines = new TextDecoder('utf-8', { fatal: true }).decode(plaintext).split(/\r?\n/).filter(Boolean);
    let records: Array<Record<string, unknown>>;
    try { records = lines.map(line => JSON.parse(line)); }
    catch { throw new Error('历史会话日志不完整或已损坏；不会创建空会话覆盖它，原日志已保留。'); }
    const header = records.shift();
    if (!header || header.type !== 'session' || header.id !== id || header.version !== selected.version) throw new Error('历史会话标识或日志版本不匹配；原日志已保留。');
    return { source: selected.path, digest: createHash('sha256').update(bytes).digest('hex'), version: selected.version,
      createdAt: typeof header.createdAt === 'number' ? header.createdAt : before.birthtimeMs, events: expandRecords(records, selected.version) };
  }
}

interface HistoricalImages { readImage(ref: ImageAttachmentRef): Promise<{ data: Uint8Array; ref: { mediaType: string } }> }
/** Convert displayable history into valid SDK model context, retaining raw events separately. */
export async function legacyMessages(transcript: LegacyTranscript, api: Api, images: HistoricalImages): Promise<Message[]> {
  const messages: Message[] = [];
  const rawUsers = transcript.events.filter(event => event.type === 'user/message').flatMap(event => {
    const data = event.data as { content?: Array<{ type?: string; text?: string }>; source?: { kind?: string } };
    if (['plugin', 'system', 'skill-catalog'].includes(data?.source?.kind ?? '')) return [];
    const raw = data?.content?.filter(block => block.type === 'text').map(block => block.text ?? '').join('') ?? '';
    const decoded = decodeUserMessage(raw);
    return [{ raw, visible: decoded.description ?? decoded.text }];
  });
  const assistant = (content: Extract<Message, { role: 'assistant' }>['content']) => ({
    role: 'assistant' as const, content, api, provider: 'todo-list', model: 'imported-history', stopReason: 'stop' as const,
    timestamp: transcript.createdAt, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  });
  for (const turn of foldHistory(transcript.events)) {
    if (turn.type === 'compaction') continue; // UI lifecycle records are never model messages.
    if (turn.type === 'user') {
      const index = rawUsers.findIndex(value => value.visible === turn.text);
      const raw = index >= 0 ? rawUsers.splice(index, 1)[0]!.raw : turn.text;
      messages.push({ role: 'user', content: raw, timestamp: transcript.createdAt });
    } else if (turn.type === 'assistant') {
      if (turn.text) messages.push(assistant([{ type: 'text', text: turn.text }]));
    } else if (!turn.argsKnown || turn.state === 'missing-result') {
      messages.push(assistant([{ type: 'text', text: `[历史工具记录：${turn.name || '名称未记录'}，${turn.state}]\n${JSON.stringify(turn.data ?? turn.args ?? '')}` }]));
    } else {
      let args: Record<string, unknown>;
      try { const value = typeof turn.args === 'string' ? JSON.parse(turn.args) : turn.args; args = value && typeof value === 'object' && !Array.isArray(value) ? value : { raw: turn.args }; }
      catch { args = { raw: turn.args }; }
      messages.push(assistant([{ type: 'toolCall', id: turn.callId, name: turn.name, arguments: args }]));
      const content: Array<TextContent | ImageContent> = [];
      const blocks = Array.isArray(turn.data) ? turn.data : [{ type: 'text', text: typeof turn.data === 'string' ? turn.data : JSON.stringify(turn.data) ?? '' }];
      for (const block of blocks) {
        if (block?.type === 'image' && block.attachment) {
          const image = await images.readImage(block.attachment);
          content.push({ type: 'image', data: Buffer.from(image.data).toString('base64'), mimeType: image.ref.mediaType });
        } else content.push({ type: 'text', text: block?.type === 'text' ? block.text : JSON.stringify(block) ?? '' });
      }
      messages.push({ role: 'toolResult', toolCallId: turn.callId, toolName: turn.name, content, isError: !turn.ok, timestamp: transcript.createdAt });
    }
  }
  return messages;
}

export interface LegacyImportRecord { transcript: LegacyTranscript; messageIds: string[] }
export function importedEvents(entries: Array<{ id: string; type: string; customType?: string; data?: unknown; message?: unknown }>, native: (messages: Message[]) => AIRawEvent[]): AIRawEvent[] {
  const imported = entries.filter(entry => entry.type === 'custom' && entry.customType === 'legacy-transcript').map(entry => entry.data as LegacyImportRecord);
  const skip = new Set(imported.flatMap(value => value.messageIds));
  return entries.flatMap(entry => {
    if (entry.type === 'custom' && entry.customType === COMPACTION_NOTICE_ENTRY) return [{ type: 'assistant/compaction', data: entry.data }];
    if (entry.type === 'custom' && entry.customType === 'legacy-transcript') return (entry.data as LegacyImportRecord).transcript.events;
    return entry.type === 'message' && !skip.has(entry.id) ? native([entry.message as Message]) : [];
  });
}
