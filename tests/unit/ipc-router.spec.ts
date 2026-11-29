import { afterEach, describe, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({
  handle: vi.fn(),
}));

vi.mock('electron', () => ({
  ipcMain: { handle: electron.handle },
}));
vi.mock('../../packages/desktop/app/main/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import type { IpcMainInvokeEvent } from 'electron';
import {
  activeChannels,
  collectIpcHandlerContributions,
  installRouter,
  isChannelAvailable,
  register,
  registerHandlers,
  routeRequest,
  type IpcHandlerContribution,
} from '../../packages/desktop/app/main/ipc/router';
import { createCoreHandlerBatch } from '../../packages/desktop/app/main/ipc/core-handlers';

const disposers: Array<() => Promise<void>> = [];
const event = {} as IpcMainInvokeEvent;

afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) {
    await dispose();
  }
  electron.handle.mockClear();
});

describe('single IPC router contributions', () => {
  it('routes only an active declared handler', async () => {
    const dispose = register('todo.get', () => ({
      ok: true,
      data: null,
    }));
    disposers.push(dispose);

    expect(isChannelAvailable('todo.get')).toBe(true);
    expect(activeChannels()).toContain('todo.get');
    await expect(routeRequest(event, 'todo.get', { id: '01ABC' })).resolves.toEqual({
      ok: true,
      data: null,
    });

    await dispose();
    expect(isChannelAvailable('todo.get')).toBe(false);
    await expect(routeRequest(event, 'todo.get', { id: '01ABC' })).resolves.toMatchObject({
      ok: false,
      code: 'no_handler',
    });
  });

  it('returns a stable unavailable result after a plugin contribution unloads', async () => {
    const dispose = register('automation.list', () => ({
      ok: true,
      data: {
        automations: [],
        runs: [],
        pendingRuns: 0,
      },
    }));
    disposers.push(dispose);

    expect(isChannelAvailable('automation.list')).toBe(true);
    await dispose();

    expect(isChannelAvailable('automation.list')).toBe(false);
    await expect(routeRequest(event, 'automation.list', undefined)).resolves.toEqual({
      ok: false,
      code: 'no_handler',
      message: 'Channel declared but no handler: automation.list',
    });
  });

  it('keeps the previous handler when a duplicate registration is rejected', async () => {
    const dispose = register('todo.list', () => ({
      ok: true,
      data: [],
    }));
    disposers.push(dispose);

    expect(() =>
      register('todo.list', () => ({
        ok: true,
        data: [],
      })),
    ).toThrow(/already active/);

    await expect(routeRequest(event, 'todo.list', { filter: {} })).resolves.toEqual({
      ok: true,
      data: [],
    });
  });

  it('commits a handler batch atomically', async () => {
    const first = register('tag.list', () => ({
      ok: true,
      data: { tags: [] },
    }));
    disposers.push(first);
    const contributions: IpcHandlerContribution[] = [
      { id: 'todo.create', value: () => ({ ok: false, code: 'test', message: 'test' }) },
      { id: 'tag.list', value: () => ({ ok: false, code: 'test', message: 'test' }) },
    ];

    expect(() => registerHandlers(contributions)).toThrow(/already active/);
    expect(isChannelAvailable('todo.create')).toBe(false);
    expect(isChannelAvailable('tag.list')).toBe(true);
  });

  it('collects installers into one contribution batch and commits it once', async () => {
    const contributions = collectIpcHandlerContributions(() => {
      register('todo.list', () => ({ ok: true, data: [] }));
      register('tag.list', () => ({ ok: true, data: { tags: [] } }));
    });
    expect(contributions.map((entry) => entry.id)).toEqual(['todo.list', 'tag.list']);
    expect(isChannelAvailable('todo.list')).toBe(false);

    disposers.push(registerHandlers(contributions));
    expect(isChannelAvailable('todo.list')).toBe(true);
    expect(isChannelAvailable('tag.list')).toBe(true);
  });

  it('captures multiple core groups and commits them in one transaction', async () => {
    const batch = createCoreHandlerBatch();
    batch.capture(() => {
      register('todo.list', () => ({ ok: true, data: [] }));
    });
    batch.capture(() => {
      register('tag.list', () => ({ ok: true, data: { tags: [] } }));
    });

    expect(batch.contributions.map((entry) => entry.id)).toEqual(['todo.list', 'tag.list']);
    expect(isChannelAvailable('todo.list')).toBe(false);
    expect(isChannelAvailable('tag.list')).toBe(false);

    disposers.push(batch.commit());
    expect(isChannelAvailable('todo.list')).toBe(true);
    expect(isChannelAvailable('tag.list')).toBe(true);
    expect(() => batch.capture(() => undefined)).toThrow(/already_committed/);
  });

  it('rejects undeclared channels before touching the registry', () => {
    expect(() =>
      register(
        'todo.explode' as never,
        (() => ({
          ok: false,
          code: 'unused',
          message: 'unused',
        })) as never,
      ),
    ).toThrow(/unknown_channel/);
    expect(isChannelAvailable('todo.explode')).toBe(false);
  });

  it('keeps one single invoke bridge and captures handler errors', async () => {
    installRouter();
    expect(electron.handle).toHaveBeenCalledWith('__todo_router__', routeRequest);

    const dispose = register('ai.health', async () => {
      throw new Error('synthetic');
    });
    disposers.push(dispose);
    await expect(routeRequest(event, 'ai.health', undefined)).resolves.toEqual({
      ok: false,
      code: 'handler_error',
      message: 'synthetic',
    });
  });
});
