import { mkdir, readdir, mkdtemp, writeFile, rename, readFile, rm } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { LegacyTranscriptStore, legacyMessages } from './legacy-transcripts';
import { PiSessionStore } from './pi-session-store';
import { conversationDir, conversationSessionsDir, conversationsRoot } from '../files/conversation-store';

/** Serializes initialization and publishes a complete native JSONL import atomically. */
export class SdkSessionStorage {
  private pending = new Map<string, Promise<SessionManager>>();
  private deleting = new Set<string>();
  readonly legacy: LegacyTranscriptStore;
  private previous: PiSessionStore;
  constructor(private workspace: string, dataDir: string, private images: Parameters<typeof legacyMessages>[2]) {
    this.legacy = new LegacyTranscriptStore(join(dataDir, 'dsh-sessions'));
    this.previous = new PiSessionStore(join(dataDir, 'pi-sessions'));
  }
  /** 一条对话的目录 —— 与 conversation.json 同级，记录与元数据同属一个对话。 */
  conversationDirectory(id: string): string {
    if (!id) throw new Error('Empty conversation id');
    return conversationDir(this.workspace, id);
  }
  /** 对话记录（SDK 会话文件）目录。 */
  directory(id: string): string {
    return conversationSessionsDir(this.workspace, id);
  }
  get(id: string): Promise<SessionManager> {
    if (this.deleting.has(id)) return Promise.reject(new Error('会话正在删除'));
    let result = this.pending.get(id);
    if (!result) {
      result = this.open(id); this.pending.set(id, result);
      result.catch(() => { if (this.pending.get(id) === result) this.pending.delete(id); });
    }
    return result;
  }
  async forget(id: string): Promise<void> {
    const opening = this.pending.get(id);
    if (opening) await opening.catch(() => {});
    if (this.pending.get(id) === opening) this.pending.delete(id);
  }
  private async open(id: string): Promise<SessionManager> {
    const dir = this.directory(id); await mkdir(dir, { recursive: true });
    const files = (await readdir(dir, { withFileTypes: true })).filter(file => file.isFile() && !file.isSymbolicLink() && file.name.endsWith('.jsonl')).map(file => file.name).sort();
    const current = files.length ? SessionManager.open(join(dir, files.at(-1)!), dir, this.workspace) : undefined;
    if (current?.getEntries().some(entry => entry.type === 'custom' && entry.customType === 'legacy-transcript')) return current;
    const legacy = await this.legacy.load(id);
    const earlier = !current ? await this.previous.load(id) : [];
    if (!legacy && current) return current;
    if (!legacy && !earlier.length) return SessionManager.create(this.workspace, dir);

    const imports = join(conversationsRoot(this.workspace), '.imports'); await mkdir(imports, { recursive: true });
    const stage = await mkdtemp(join(imports, 'session-'));
    try {
      const manager = SessionManager.create(this.workspace, stage);
      const messageIds: string[] = [];
      if (legacy) {
        for (const message of await legacyMessages(legacy, 'openai-completions', this.images)) messageIds.push(manager.appendMessage(message));
        manager.appendCustomEntry('legacy-transcript', { transcript: legacy, messageIds });
      }
      for (const message of earlier) manager.appendMessage(message as Parameters<SessionManager['appendMessage']>[0]);
      const prefix = manager.getEntries();
      const existing = current?.getEntries() ?? [];
      const ids = new Set(prefix.map(entry => entry.id));
      if (existing.some(entry => ids.has(entry.id))) throw new Error('历史会话条目标识冲突；原文件已保留，请重试。');
      const parentId = prefix.at(-1)?.id ?? null;
      const merged = [...prefix, ...existing.map(entry => entry.parentId === null ? { ...entry, parentId } : entry)];
      const header = current?.getHeader() ?? manager.getHeader();
      const stagedFile = manager.getSessionFile()!;
      // Public SDK header/entry types also preserve user-only logs; native Pi
      // otherwise defers its first write until an assistant response exists.
      await writeFile(stagedFile, [header, ...merged].map(entry => JSON.stringify(entry)).join('\n') + '\n', { mode: 0o600 });
      SessionManager.open(stagedFile, stage, this.workspace).buildSessionContext();
      const target = current?.getSessionFile() ?? join(dir, basename(stagedFile));
      if (current) await writeFile(`${target}.before-legacy-import.bak`, await readFile(target), { flag: 'wx', mode: 0o600 }).catch(error => {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      });
      await rename(stagedFile, target);
      return SessionManager.open(target, dir, this.workspace);
    } finally { await rm(stage, { recursive: true, force: true }); }
  }
  async remove(id: string): Promise<void> {
    this.deleting.add(id);
    try {
      await this.forget(id);
      await rm(this.directory(id), { recursive: true, force: true });
      await this.previous.remove(id);
      // Each path is an encoded conversation directory validated below its
      // configured historical root; shared content-addressed images remain.
      for (const path of await this.legacy.directories(id)) await rm(path, { recursive: true, force: true });
    } finally { this.deleting.delete(id); }
  }
}
