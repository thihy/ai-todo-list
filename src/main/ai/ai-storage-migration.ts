// 1.1.0 迁移：AI 对话记录从 <dataDir>/pi-sdk/sessions 搬进工作区。
//
// 旧布局：
//   <dataDir>/pi-sdk/sessions/<base64url(conversationId)>/*.jsonl
//   <dataDir>/pi-sdk/images/<sha256>
//
// 新布局（对话自包含在一个目录里）：
//   <workspace>/conversations/<base64url(conversationId)>/
//     conversation.json   列表元数据
//     sessions/*.jsonl    对话记录
//   <workspace>/images/<sha256>
//
// 搬迁策略：先复制、确认落盘后再删原件。任何一步失败都保留原件 ——
// 用户的聊天记录不能因为一次搬家丢掉。

import { cpSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { conversationSessionsDir, conversationsRoot } from '../files/conversation-store';

export interface AiStorageMigration {
  /** 搬走的对话记录目录数。 */
  sessions: number;
  /** 搬走的图片数。 */
  images: number;
}

export function migrateLegacyAiStorage(dataDir: string, workspace: string): AiStorageMigration {
  const legacyRoot = join(dataDir, 'pi-sdk');
  const sessions = migrateSessions(join(legacyRoot, 'sessions'), workspace);
  const images = migrateImages(join(legacyRoot, 'images'), workspace);
  return { sessions, images };
}

function migrateSessions(legacyDir: string, workspace: string): number {
  if (!existsSync(legacyDir)) return 0;
  let entries: string[] = [];
  try {
    entries = readdirSync(legacyDir, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name);
  } catch {
    return 0;
  }
  let moved = 0;
  for (const name of entries) {
    const id = decodeConversationId(name);
    if (!id) continue;
    const from = join(legacyDir, name);
    const to = conversationSessionsDir(workspace, id);
    if (existsSync(to)) continue; // 目标已有记录 —— 不覆盖，原件也留着。
    try {
      cpSync(from, to, { recursive: true, force: false, errorOnExist: false });
      rmSync(from, { recursive: true, force: true });
      moved++;
    } catch {
      // 搬不动就留着原件，下次启动再试。
    }
  }
  return moved;
}

function migrateImages(legacyDir: string, workspace: string): number {
  if (!existsSync(legacyDir)) return 0;
  const target = join(workspace, 'images');
  let entries: string[] = [];
  try {
    entries = readdirSync(legacyDir, { withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => entry.name);
  } catch {
    return 0;
  }
  let moved = 0;
  for (const name of entries) {
    const from = join(legacyDir, name);
    const to = join(target, name);
    if (existsSync(to)) continue;
    try {
      cpSync(from, to, { force: false, errorOnExist: false });
      rmSync(from, { force: true });
      moved++;
    } catch {
      // 同上：搬不动就留着原件。
    }
  }
  try {
    if (existsSync(legacyDir) && readdirSync(legacyDir).length === 0) rmSync(legacyDir, { recursive: true, force: true });
  } catch {
    // 目录非空或删不掉都不影响运行。
  }
  return moved;
}

/** base64url 目录名 → 对话 id。解不出来就返回 null（跳过这个目录）。 */
function decodeConversationId(name: string): string | null {
  try {
    const id = Buffer.from(name, 'base64url').toString('utf8');
    return id && !id.includes('\uFFFD') ? id : null;
  } catch {
    return null;
  }
}

/** 工作区里的对话根目录（诊断用）。 */
export function workspaceConversationsRoot(workspace: string): string {
  return conversationsRoot(workspace);
}

/** 旧 pi-sdk 目录是否还在（诊断用）。 */
export function legacyAiRootExists(dataDir: string): boolean {
  const legacyRoot = join(dataDir, 'pi-sdk');
  try {
    return statSync(legacyRoot).isDirectory();
  } catch {
    return false;
  }
}
