import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { conversationDir, conversationSessionsDir } from '../files/conversation-store';

/**
 * 一条对话的会话文件存储。
 *
 * 2.0 起只有一种位置：<workspace>/conversations/<id>/sessions/*.jsonl。
 * 1.x 的 dsh-sessions / pi-sessions 回退源随兼容层一起删掉了 —— 这里不再
 * 扫描、合并或导入任何旧目录。
 */
export class SdkSessionStorage {
  private pending = new Map<string, Promise<SessionManager>>();
  private deleting = new Set<string>();
  constructor(private workspace: string) {}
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
    const files = (await readdir(dir, { withFileTypes: true }))
      .filter(file => file.isFile() && !file.isSymbolicLink() && file.name.endsWith('.jsonl'))
      .map(file => file.name)
      .sort();
    const current = files.length ? SessionManager.open(join(dir, files.at(-1)!), dir, this.workspace) : undefined;
    return current ?? SessionManager.create(this.workspace, dir);
  }
  async remove(id: string): Promise<void> {
    this.deleting.add(id);
    try {
      await this.forget(id);
      await rm(this.directory(id), { recursive: true, force: true });
    } finally { this.deleting.delete(id); }
  }
}
