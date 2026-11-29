// 桌宠状态的落盘位置。
//
//   <dataDir>/pet-agent/host.json    宿主状态（面板开关、角色、聊天记录…）
//   <dataDir>/pet-agent/state.json   pet-agent 协调状态（works / outbox…）
//
// 2.0 起只有文件。老版本把这两份状态塞在同一个 pet.sqlite 的两张单行表里
// （pet_host / pet_agent_state），那条迁移路径随兼容层一起删掉了。

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { PetCharacter, PetChatMessage } from '../../shared/pet-types';

export const PET_SUBDIR = 'pet-agent';
export const PET_HOST_FILENAME = 'host.json';
export const PET_STATE_FILENAME = 'state.json';

/** 桌宠宿主状态。 */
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
