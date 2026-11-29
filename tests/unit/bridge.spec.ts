// Unit tests for the JSON-RPC bridge. Uses a real local socket: a Unix domain
// socket outside Windows and a named pipe on Windows.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createConnection } from 'node:net';
import { unlinkSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { JsonRpcBridge } from '../../packages/desktop/app/main/sdk/bridge';
import type { TodoListSdk } from '../../packages/desktop/app/main/sdk/sdk';

const isWin = process.platform === 'win32';
const SOCKET = isWin
  ? `\\\\.\\pipe\\todo-list-bridge-test-${process.pid}-${Date.now()}`
  : join(tmpdir(), `todo-list-bridge-test-${Date.now()}.sock`);

const fakeSdk: TodoListSdk = {
  todo: {
    list: () => [{ id: 't1', title: 'hello', status: 'next', priority: 'p2', tags: [], createdAt: 0, updatedAt: 0 } as never],
    get: () => null,
    create: () => ({ id: 't2' } as never),
    update: () => ({ id: 't3' } as never),
    delete: () => undefined,
    restore: () => undefined,
    search: () => [],
    stats: () => ({ total: 1, done: 0, inProgress: 0, completionRate: 0, aiInvocations: 0, aiCostUsd: 0 }),
  },
  content: {
    readBody: () => ({ body: '', version: 0 }),
    writeBody: () => ({ body: '', version: 1 }),
    history: () => [],
    restoreVersion: () => undefined,
  },
  drawing: {
    list: () => [],
    read: () => ({ scene: { elements: [] }, meta: { id: 'd1' } as never }),
    save: () => ({ id: 'd2' } as never),
    delete: () => undefined,
  },
  version: '0.1.0',
};

let bridge: JsonRpcBridge;

// `start()` refuses to bind without a capability token (defence in depth —
// index.ts gates on settings.sdkBridge.enabled). Pass a token, as production
// does, so every platform exercises the authenticated path.
const TOKEN = 'test-capability-token';

beforeAll(() => {
  bridge = new JsonRpcBridge(fakeSdk, SOCKET, { token: TOKEN });
  bridge.start();
  // Give the server a tick to bind
  return new Promise<void>((resolve) => setTimeout(resolve, 50));
});

afterAll(() => {
  bridge.stop();
  if (!isWin && existsSync(SOCKET)) unlinkSync(SOCKET);
});

function call(method: string, params: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const sock = createConnection(SOCKET);
    const chunks: Buffer[] = [];
    sock.on('data', (c) => chunks.push(c));
    sock.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      try {
        const lines = text.split('\n').filter(Boolean);
        const responses = lines.map((l) => JSON.parse(l));
        // Return the last response that matches our id
        const last = responses[responses.length - 1];
        resolve(last);
      } catch (err) {
        reject(err);
      }
    });
    sock.on('error', reject);
    // The first line of every connection must carry the capability token
    // (packages/desktop/app/main/sdk/bridge.ts → handle()). The bridge consumes it and does
    // not treat it as a request, so the reply we care about is the second one.
    sock.write(JSON.stringify({ auth: TOKEN }) + '\n');
    const req = { jsonrpc: '2.0', id: 1, method, params };
    sock.end(JSON.stringify(req) + '\n');
  });
}

describe('JsonRpcBridge', () => {
  it('returns sdk.version', async () => {
    const res = (await call('sdk.version', {})) as { result: string };
    expect(res.result).toBe('0.1.0');
  });

  it('forwards todo.list', async () => {
    const res = (await call('todo.list', { filter: {} })) as { result: Array<{ id: string }> };
    expect(res.result).toHaveLength(1);
    expect(res.result[0].id).toBe('t1');
  });

  it('rejects unknown method with -32601 (JSON-RPC method not found)', async () => {
    // The allowlist check in dispatch() answers with -32601 before any SDK
    // call happens, so this never reaches the generic -32000 handler-error
    // path. This assertion said -32000 and had never run (the whole spec is
    // skipIf(win32)), so the mismatch went unnoticed until CI on Linux.
    const res = (await call('bogus.method', {})) as { error: { code: number; message: string } };
    expect(res.error.code).toBe(-32601);
    expect(res.error.message).toContain('bogus.method');
  });

  it('returns parse error on bad json', async () => {
    const res = await new Promise<{ error: { code: number } }>((resolve, reject) => {
      const sock = createConnection(SOCKET);
      const chunks: Buffer[] = [];
      sock.on('data', (c) => chunks.push(c));
      sock.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString('utf8').trim())));
      sock.on('error', reject);
      // Auth first, so the malformed line is parsed as a request (-32700)
      // rather than rejected as unauthenticated (-32001).
      sock.write(JSON.stringify({ auth: TOKEN }) + '\n');
      sock.end('not-json\n');
    });
    expect(res.error.code).toBe(-32700);
  });

  it('releases the local IPC endpoint when stopped', async () => {
    const endpoint = isWin
      ? `\\\\.\\pipe\\todo-list-bridge-stop-test-${process.pid}-${Date.now()}`
      : join(tmpdir(), `todo-list-bridge-stop-test-${Date.now()}.sock`);
    const local = new JsonRpcBridge(fakeSdk, endpoint, { token: TOKEN });
    local.start();
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    local.stop();

    await expect(new Promise<void>((resolve, reject) => {
      const socket = createConnection(endpoint);
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      socket.once('error', reject);
    })).rejects.toBeDefined();

    if (!isWin && existsSync(endpoint)) unlinkSync(endpoint);
  });
});
