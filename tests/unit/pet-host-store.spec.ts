// 桌宠状态：pet.sqlite → host.json / state.json。
//
// 契约：
//   - 没有旧库 → 什么都不做
//   - 有旧库 → 读出两张表的 json，写成文件，删掉库文件
//   - 文件已存在时以文件为准（不覆盖），旧库仍然删掉

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import {
  emptyPetHostState,
  migrateLegacyPetStore,
  petDir,
  readPetHostState,
  writePetHostState,
} from '../../src/main/pet/pet-store';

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

  it('migrates a legacy pet.sqlite and removes it', async () => {
    const dir2 = petDir(dir);
    mkdirSync(dir2, { recursive: true });
    const db = new Database(join(dir2, 'pet.sqlite'));
    db.exec('CREATE TABLE pet_host (id INTEGER PRIMARY KEY CHECK(id=1), json TEXT NOT NULL)');
    db.exec('CREATE TABLE pet_agent_state (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, json TEXT NOT NULL)');
    db.prepare('INSERT INTO pet_host(id,json) VALUES(1,?)').run(JSON.stringify({ enabled: true, character: 'cat', panelOpen: false, motion: true, conversationId: 'conv-9', workers: {}, messages: [], notices: [] }));
    db.prepare('INSERT INTO pet_agent_state(id,revision,json) VALUES(1,0,?)').run(JSON.stringify({ version: 1, works: {}, messages: {}, outbox: {} }));
    db.close();

    const result = await migrateLegacyPetStore(dir);
    expect(result.migrated).toBe(true);
    expect(result.removed).toBe(true);
    expect(existsSync(join(dir2, 'pet.sqlite'))).toBe(false);
    expect(readPetHostState(dir2)?.conversationId).toBe('conv-9');
    const state = JSON.parse(readFileSync(join(dir2, 'state.json'), 'utf8')) as { version: number };
    expect(state.version).toBe(1);
  });

  it('is a no-op when there is no legacy database', async () => {
    const result = await migrateLegacyPetStore(dir);
    expect(result.migrated).toBe(false);
    expect(result.removed).toBe(false);
  });
});
