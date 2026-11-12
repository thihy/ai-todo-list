// 桌宠状态的落盘位置 —— 1.1.0 起不再用 SQLite。
//
//   <dataDir>/pet-agent/host.json    宿主状态（面板开关、角色、聊天记录…）
//   <dataDir>/pet-agent/state.json   pet-agent 协调状态（works / outbox…）
//
// 老版本把这两份状态塞在同一个 pet.sqlite 的两张单行表里（pet_host /
// pet_agent_state）。升级时读出来写成 JSON，然后删掉那个库文件。

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { PetCharacter, PetChatMessage } from '../../shared/pet-types';

export const PET_SUBDIR = 'pet-agent';
export const PET_HOST_FILENAME = 'host.json';
export const PET_STATE_FILENAME = 'state.json';
export const LEGACY_PET_DB_FILENAME = 'pet.sqlite';

/** 桌宠宿主状态（原来存在 pet_host 表的 json 列里）。 */
export interface PetHostState {
  enabled: boolean;
  character: PetCharacter;
  panelOpen: boolean;
  motion: boolean;
  conversationId: string;
  workers: Record<string, string>;
  messages: PetChatMessage[];
  notices: string[];
  bounds?: { x: number; y: number };
}

export function petDir(rootDir: string): string {
  return join(rootDir, PET_SUBDIR);
}

/** 新建一个空的宿主状态。 */
export function emptyPetHostState(): PetHostState {
  return {
    enabled: false,
    character: 'cat',
    panelOpen: false,
    motion: true,
    conversationId: '',
    workers: {},
    messages: [],
    notices: [],
  };
}

/** 读宿主状态；文件不存在或损坏时返回 null。 */
export function readPetHostState(dir: string): PetHostState | null {
  try {
    const parsed = JSON.parse(readFileSync(join(dir, PET_HOST_FILENAME), 'utf8')) as PetHostState;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      ...emptyPetHostState(),
      ...parsed,
      workers: parsed.workers && typeof parsed.workers === 'object' ? parsed.workers : {},
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      notices: Array.isArray(parsed.notices) ? parsed.notices : [],
    };
  } catch {
    return null;
  }
}

/** 原子写宿主状态。 */
export function writePetHostState(dir: string, state: PetHostState): void {
  mkdirSync(dir, { recursive: true });
  const target = join(dir, PET_HOST_FILENAME);
  const temporary = `${target}.${randomUUID()}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\r\n`, 'utf8');
  renameSync(temporary, target);
}

export interface PetStoreMigration {
  /** 是否读到了旧库并完成搬迁。 */
  migrated: boolean;
  /** 旧库文件是否已删除。 */
  removed: boolean;
}

/**
 * 把旧 pet.sqlite 里的两张表搬成 JSON 文件，然后删掉库文件。
 *
 * 幂等：JSON 文件已存在时以文件为准，只删旧库。
 */
export async function migrateLegacyPetStore(rootDir: string): Promise<PetStoreMigration> {
  const dir = petDir(rootDir);
  const legacy = join(dir, LEGACY_PET_DB_FILENAME);
  if (!existsSync(legacy)) return { migrated: false, removed: false };
  let host: PetHostState | null = null;
  let agentState: unknown = null;
  try {
    const module = await import('better-sqlite3');
    const Database = module.default;
    const db = new Database(legacy);
    try {
      const hostRow = db.prepare('SELECT json FROM pet_host WHERE id=1').get() as { json: string } | undefined;
      if (hostRow?.json) {
        try {
          host = JSON.parse(hostRow.json) as PetHostState;
        } catch {
          host = null;
        }
      }
      const stateRow = db.prepare('SELECT json FROM pet_agent_state WHERE id=1').get() as { json: string } | undefined;
      if (stateRow?.json) {
        try {
          agentState = JSON.parse(stateRow.json);
        } catch {
          agentState = null;
        }
      }
    } finally {
      db.close();
    }
  } catch (error) {
    // 读不动就保持原样 —— 下次启动再试，绝不删用户数据。
    throw error;
  }
  mkdirSync(dir, { recursive: true });
  if (host && !existsSync(join(dir, PET_HOST_FILENAME))) writePetHostState(dir, host);
  if (agentState && !existsSync(join(dir, PET_STATE_FILENAME))) {
    const target = join(dir, PET_STATE_FILENAME);
    const temporary = `${target}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(agentState), 'utf8');
    renameSync(temporary, target);
  }
  rmSync(legacy, { force: true });
  rmSync(`${legacy}-wal`, { force: true });
  rmSync(`${legacy}-shm`, { force: true });
  return { migrated: Boolean(host || agentState), removed: true };
}
