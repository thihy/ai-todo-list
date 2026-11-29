// 桌宠状态：host.json / state.json。
//
// 2.0 起只有文件 —— 旧版的 pet.sqlite 迁移路径随兼容层一起删掉了，
// 这里只锁住「宿主状态读写 JSON 文件」这一条契约。

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  emptyPetHostState,
  petDir,
  readPetHostState,
  writePetHostState,
} from '../../packages/desktop/app/main/pet/pet-store';

describe('桌宠状态文件', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'todo-list-pet-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('round-trips the host state through a JSON file', () => {
    const state = { ...emptyPetHostState(), enabled: true, conversationId: 'conv-1' };
    writePetHostState(petDir(dir), state);
    const loaded = readPetHostState(petDir(dir));
    expect(loaded?.enabled).toBe(true);
    expect(loaded?.conversationId).toBe('conv-1');
    expect(readPetHostState(join(dir, 'missing'))).toBeNull();
  });
});
