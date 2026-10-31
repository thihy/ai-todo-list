import { mkdir, readFile, rename, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
export interface PiCompaction { through: number; summary: string }

/** Reader for application Pi JSON transcripts created before SDK JSONL storage. */
export class PiSessionStore {
  constructor(private root: string) {}
  private path(id: string): string {
    if (!id) throw new Error('Empty conversation id');
    return join(this.root, `${Buffer.from(id).toString('base64url')}.json`);
  }
  async load(id: string): Promise<AgentMessage[]> {
    let text: string;
    try { text = await readFile(this.path(id), 'utf8'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const data = JSON.parse(text);
    if (data.version !== 1 || data.id !== id || !Array.isArray(data.messages)) throw new Error('Invalid Pi session');
    return data.messages;
  }
  async save(id: string, messages: AgentMessage[]): Promise<void> {
    const target = this.path(id);
    await mkdir(this.root, { recursive: true });
    const temporary = `${target}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify({ version: 1, id, messages }), { encoding: 'utf8', mode: 0o600 });
      await rename(temporary, target);
    } finally { await rm(temporary, { force: true }); }
  }
  async loadCompaction(id: string): Promise<PiCompaction | undefined> {
    let text: string;
    try { text = await readFile(`${this.path(id)}.context`, 'utf8'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
    const value = JSON.parse(text);
    if (!Number.isSafeInteger(value.through) || value.through < 0 || typeof value.summary !== 'string') throw new Error('Invalid Pi compaction');
    return value;
  }
  async saveCompaction(id: string, value: PiCompaction): Promise<void> {
    await mkdir(this.root, { recursive: true });
    const target = `${this.path(id)}.context`, temporary = `${target}.${randomUUID()}.tmp`;
    try { await writeFile(temporary, JSON.stringify(value), { mode: 0o600 }); await rename(temporary, target); }
    finally { await rm(temporary, { force: true }); }
  }
  async remove(id: string): Promise<void> { await rm(`${this.path(id)}.context`, { force: true }); await rm(this.path(id), { force: true }); }
}
