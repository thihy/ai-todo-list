import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import type { Repository, State } from './types.js';
export const emptyState = (): State => ({ version: 1, works: {}, messages: {}, outbox: {} });
export class MemoryRepository implements Repository {
  private state: State;
  constructor(initial = emptyState()) { this.state = structuredClone(initial); }
  read(): State { return structuredClone(this.state); }
  update(change: (state: State) => void): void {
    const next = this.read(); change(next); this.state = structuredClone(next);
  }
}
/**
 * File-backed repository: the whole agent state lives in one JSON file.
 *
 * 1.1.0 起应用不再依赖 SQLite —— 桌宠的协调状态（works / messages /
 * outbox）改为一个 JSON 文件，写入走「临时文件 + rename」保证原子性。
 */
export class FileRepository implements Repository {
  constructor(private file: string) {
    mkdirSync(dirname(this.file), { recursive: true });
  }
  read(): State {
    let text: string;
    try {
      text = readFileSync(this.file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyState();
      throw error;
    }
    const state = JSON.parse(text) as State;
    if (state.version !== 1) throw new Error('Unsupported pet-agent schema version');
    return state;
  }
  update(change: (state: State) => void): void {
    const state = this.read();
    change(state);
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(state), 'utf8');
    renameSync(temporary, this.file);
  }
}

export interface SqliteConnection {
  exec(sql: string): unknown;
  prepare(sql: string): {
    get(...params: unknown[]): unknown;
    run(...params: unknown[]): unknown;
  };
}
/** Accepts a host-owned better-sqlite3 or node:sqlite-compatible synchronous connection. */
export class SqliteRepository implements Repository {
  constructor(private db: SqliteConnection) {
    db.exec('CREATE TABLE IF NOT EXISTS pet_agent_state (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, json TEXT NOT NULL)');
    db.prepare('INSERT OR IGNORE INTO pet_agent_state(id,revision,json) VALUES(1,0,?)').run(JSON.stringify(emptyState()));
    this.read();
  }
  read(): State {
    const row = this.db.prepare('SELECT json FROM pet_agent_state WHERE id=1').get() as { json: string };
    const state = JSON.parse(row.json) as State;
    if (state.version !== 1) throw new Error('Unsupported pet-agent schema version');
    return state;
  }
  update(change: (state: State) => void): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const state = this.read(); change(state);
      this.db.prepare('UPDATE pet_agent_state SET revision=revision+1,json=? WHERE id=1').run(JSON.stringify(state));
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
}
