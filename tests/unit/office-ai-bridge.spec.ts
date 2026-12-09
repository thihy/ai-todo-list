import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { WebContents } from 'electron';
import type {
  OfficeGuest,
  OfficeToolBridge,
} from '../../packages/plugin-editor-office/src/ai-bridge';

type Listener = (event: unknown, ...args: unknown[]) => void;

const electron = vi.hoisted(() => {
  const listeners = new Map<string, Set<Listener>>();
  return {
    ipcMain: {
      on(channel: string, listener: Listener) {
        const channelListeners = listeners.get(channel) ?? new Set<Listener>();
        channelListeners.add(listener);
        listeners.set(channel, channelListeners);
      },
      off(channel: string, listener: Listener) {
        listeners.get(channel)?.delete(listener);
      },
      emit(channel: string, event: unknown, ...args: unknown[]) {
        for (const listener of listeners.get(channel) ?? []) {
          listener(event, ...args);
        }
      },
      clear() {
        listeners.clear();
      },
    },
  };
});

vi.mock('electron', () => ({
  ipcMain: electron.ipcMain,
  default: { ipcMain: electron.ipcMain },
}));

let createOfficeToolBridge: typeof import(
  '../../packages/plugin-editor-office/src/ai-bridge'
).createOfficeToolBridge;

beforeAll(async () => {
  ({ createOfficeToolBridge } = await import(
    '../../packages/plugin-editor-office/src/ai-bridge'
  ));
});

const createBridge = () => createOfficeToolBridge({
  ipcMain: electron.ipcMain as never,
});

interface CommandMessage {
  requestId: string;
  command: string;
  payload: Record<string, unknown>;
}

interface FakeGuest {
  guest: OfficeGuest;
  contents: {
    id: number;
    isDestroyed: ReturnType<typeof vi.fn>;
    once: ReturnType<typeof vi.fn>;
    send: ReturnType<typeof vi.fn>;
    destroy: () => void;
  };
  commands: CommandMessage[];
  authorizeSave: ReturnType<typeof vi.fn>;
}

let bridge: OfficeToolBridge | undefined;

afterEach(() => {
  bridge?.dispose();
  bridge = undefined;
  electron.ipcMain.clear();
});

function createGuest(
  id: number,
  path: string,
  kind: OfficeGuest['kind'] = 'word',
  presentation?: OfficeGuest['presentation'],
): FakeGuest {
  const destroyedListeners = new Set<() => void>();
  const commands: CommandMessage[] = [];
  let destroyed = false;
  const contents = {
    id,
    isDestroyed: vi.fn(() => destroyed),
    once: vi.fn((event: string, listener: () => void) => {
      if (event === 'destroyed') destroyedListeners.add(listener);
      return contents;
    }),
    send: vi.fn((channel: string, message: CommandMessage) => {
      expect(channel).toMatch(/^(docs|sheets):mcp-command$/);
      commands.push(message);
    }),
    destroy: () => {
      destroyed = true;
      for (const listener of destroyedListeners) listener();
    },
  };
  const authorizeSave = vi.fn();
  return {
    guest: {
      contents: contents as unknown as WebContents,
      path,
      kind,
      ...(kind === 'sheets' ? { authorizeSave } : {}),
      ...(presentation ? { presentation } : {}),
    },
    contents,
    commands,
    authorizeSave,
  };
}

function announceReady(guest: FakeGuest): void {
  electron.ipcMain.emit(
    guest.guest.kind === 'word' ? 'docs:mcp-ready' : 'sheets:mcp-ready',
    { sender: { id: guest.contents.id } },
  );
}

function respond(
  guest: FakeGuest,
  command: CommandMessage,
  value: unknown,
): void {
  electron.ipcMain.emit(
    command.command === 'read_sheet'
      || command.command === 'save_sheet'
      || command.command === 'apply_ops' && guest.guest.kind === 'sheets'
      ? 'sheets:mcp-result'
      : 'docs:mcp-result',
    { sender: { id: guest.contents.id } },
    {
      requestId: command.requestId,
      ok: true,
      result: value,
    },
  );
}

async function nextCommand(guest: FakeGuest): Promise<CommandMessage> {
  await vi.waitFor(() => {
    expect(guest.commands.length).toBeGreaterThan(0);
  });
  return guest.commands.shift()!;
}

function documentRevision(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

async function inspect(
  toolBridge: OfficeToolBridge,
  guest: FakeGuest,
  focusedPath: () => string | undefined,
) {
  return inspectResult(await toolBridge.execute(
    'inspect',
    {},
    focusedPath,
    new AbortController().signal,
  ));
}

function inspectResult(value: unknown): {
  session: string;
  format: string;
  fileName: string;
  revision: string | null;
} {
  return value as {
    session: string;
    format: string;
    fileName: string;
    revision: string | null;
  };
}

describe('Office live editor tool bridge', () => {
  it('reads, edits, refreshes the revision and strips control fields', async () => {
    const guest = createGuest(1, 'D:/tasks/one/plan.docx');
    bridge = createBridge();
    bridge.attach(guest.guest);
    announceReady(guest);
    const focusedPath = () => guest.guest.path;
    const { session } = await inspect(bridge, guest, focusedPath);

    const read = bridge.execute(
      'read_document',
      { session },
      focusedPath,
      new AbortController().signal,
    );
    const firstRead = await nextCommand(guest);
    expect(firstRead.command).toBe('read_document');
    respond(guest, firstRead, { text: 'old content' });
    const readResult = await read as {
      revision: string;
      content: { text: string };
    };
    expect(readResult.revision).toBe(documentRevision({ text: 'old content' }));

    const edit = bridge.execute(
      'edit_document',
      {
        session,
        revision: readResult.revision,
        operation: 'replace_blocks',
        startBlockIndex: 0,
        endBlockIndex: 0,
        html: '<p>new title</p>',
      },
      focusedPath,
      new AbortController().signal,
    );
    const staleCheck = await nextCommand(guest);
    expect(staleCheck.command).toBe('read_document');
    respond(guest, staleCheck, { text: 'old content' });

    const editCommand = await nextCommand(guest);
    expect(editCommand).toMatchObject({
      command: 'replace_blocks',
      payload: {
        startBlockIndex: 0,
        endBlockIndex: 0,
        html: '<p>new title</p>',
      },
    });
    expect(editCommand.payload).not.toHaveProperty('session');
    expect(editCommand.payload).not.toHaveProperty('revision');
    expect(editCommand.payload).not.toHaveProperty('operation');
    respond(guest, editCommand, { summary: 'replaced one block' });

    const refresh = await nextCommand(guest);
    expect(refresh.command).toBe('read_document');
    respond(guest, refresh, { text: 'new title' });

    await expect(edit).resolves.toMatchObject({
      result: { summary: 'replaced one block' },
      revision: documentRevision({ text: 'new title' }),
    });
  });

  it('rejects a write when the user changed the document after the read', async () => {
    const guest = createGuest(2, 'D:/tasks/one/plan.docx');
    bridge = createBridge();
    bridge.attach(guest.guest);
    announceReady(guest);
    const focusedPath = () => guest.guest.path;
    const { session } = await inspect(bridge, guest, focusedPath);

    const read = bridge.execute(
      'read_document',
      { session },
      focusedPath,
      new AbortController().signal,
    );
    const readCommand = await nextCommand(guest);
    respond(guest, readCommand, { text: 'before' });
    const readResult = await read as { revision: string };

    const edit = bridge.execute(
      'edit_document',
      {
        session,
        revision: readResult.revision,
        operation: 'insert_content',
        html: '<p>new</p>',
      },
      focusedPath,
      new AbortController().signal,
    );
    const staleCheck = await nextCommand(guest);
    respond(guest, staleCheck, { text: 'changed by user' });

    await expect(edit).rejects.toThrow('内容已变化');
    expect(guest.commands).toHaveLength(0);
  });

  it('saves back to the existing task file with overwrite enabled', async () => {
    const guest = createGuest(3, 'D:/tasks/one/plan.docx');
    bridge = createBridge();
    bridge.attach(guest.guest);
    announceReady(guest);
    const focusedPath = () => guest.guest.path;
    const { session } = await inspect(bridge, guest, focusedPath);

    const read = bridge.execute(
      'read_document',
      { session },
      focusedPath,
      new AbortController().signal,
    );
    respond(guest, await nextCommand(guest), { text: 'content' });
    await read;

    const save = bridge.execute(
      'save',
      { session },
      focusedPath,
      new AbortController().signal,
    );
    const saveCommand = await nextCommand(guest);
    expect(saveCommand).toMatchObject({
      command: 'save_document',
      payload: {
        path: guest.guest.path,
        overwrite: true,
      },
    });
    respond(guest, saveCommand, { ok: true, path: guest.guest.path });

    const refresh = await nextCommand(guest);
    expect(refresh.command).toBe('read_document');
    respond(guest, refresh, { text: 'content' });
    await expect(save).resolves.toMatchObject({
      result: { ok: true, path: guest.guest.path },
    });
  });

  it('authorizes the active Excel guest before saving its original file', async () => {
    const guest = createGuest(11, 'D:/tasks/one/ledger.xlsx', 'sheets');
    bridge = createBridge();
    bridge.attach(guest.guest);
    announceReady(guest);
    const focusedPath = () => guest.guest.path;
    const { session } = await inspect(bridge, guest, focusedPath);

    const read = bridge.execute(
      'read_sheet',
      { session },
      focusedPath,
      new AbortController().signal,
    );
    respond(guest, await nextCommand(guest), {
      context: { activeSheetId: 'sheet-1' },
    });
    await read;

    const save = bridge.execute(
      'save',
      { session },
      focusedPath,
      new AbortController().signal,
    );
    const saveCommand = await nextCommand(guest);
    expect(guest.authorizeSave).toHaveBeenCalledOnce();
    expect(saveCommand).toMatchObject({
      command: 'save_sheet',
      payload: {
        path: guest.guest.path,
        overwrite: true,
      },
    });
    respond(guest, saveCommand, { ok: true, path: guest.guest.path });

    const refresh = await nextCommand(guest);
    expect(refresh.command).toBe('read_sheet');
    respond(guest, refresh, {
      context: { activeSheetId: 'sheet-1' },
    });
    await expect(save).resolves.toMatchObject({
      result: { ok: true, path: guest.guest.path },
    });
  });

  it('rejects an old session after the focused document changes', async () => {
    const first = createGuest(4, 'D:/tasks/one/first.docx');
    const second = createGuest(5, 'D:/tasks/one/second.docx');
    bridge = createBridge();
    bridge.attach(first.guest);
    bridge.attach(second.guest);
    announceReady(first);
    announceReady(second);
    let focused = first.guest.path;
    const focusedPath = () => focused;
    const { session } = await inspect(bridge, first, focusedPath);

    focused = second.guest.path;
    await expect(bridge.execute(
      'read_document',
      { session },
      focusedPath,
      new AbortController().signal,
    )).rejects.toThrow('文档会话已切换');
  });

  it('cancels pending work when the editor closes', async () => {
    const guest = createGuest(6, 'D:/tasks/one/plan.docx');
    bridge = createBridge();
    bridge.attach(guest.guest);
    announceReady(guest);
    const focusedPath = () => guest.guest.path;
    const { session } = await inspect(bridge, guest, focusedPath);

    const read = bridge.execute(
      'read_document',
      { session },
      focusedPath,
      new AbortController().signal,
    );
    await nextCommand(guest);
    guest.contents.destroy();
    await expect(read).rejects.toThrow('文档已关闭');
  });

  it('preserves a readiness signal that arrives before guest attachment', async () => {
    const guest = createGuest(10, 'D:/tasks/one/plan.docx');
    bridge = createBridge();
    announceReady(guest);
    bridge.attach(guest.guest);
    const focusedPath = () => guest.guest.path;
    const { session } = await inspect(bridge, guest, focusedPath);

    const read = bridge.execute(
      'read_document',
      { session },
      focusedPath,
      new AbortController().signal,
    );
    const command = await nextCommand(guest);
    expect(command.command).toBe('read_document');
    respond(guest, command, { text: 'content' });
    await expect(read).resolves.toMatchObject({ revision: expect.any(String) });
  });

  it('serializes commands for the same document', async () => {
    const guest = createGuest(7, 'D:/tasks/one/plan.docx');
    bridge = createBridge();
    bridge.attach(guest.guest);
    announceReady(guest);
    const focusedPath = () => guest.guest.path;
    const { session } = await inspect(bridge, guest, focusedPath);

    const first = bridge.execute(
      'read_document',
      { session },
      focusedPath,
      new AbortController().signal,
    );
    const second = bridge.execute(
      'read_document',
      { session },
      focusedPath,
      new AbortController().signal,
    );
    const firstCommand = await nextCommand(guest);
    expect(guest.commands).toHaveLength(0);
    respond(guest, firstCommand, { text: 'first' });
    const secondCommand = await nextCommand(guest);
    respond(guest, secondCommand, { text: 'second' });

    await expect(first).resolves.toMatchObject({
      revision: documentRevision({ text: 'first' }),
    });
    await expect(second).resolves.toMatchObject({
      revision: documentRevision({ text: 'second' }),
    });
  });

  it('uses the fixed read program and never returns PPT bytes', async () => {
    const presentation = vi.fn(async (request: Record<string, unknown>) => ({
      ok: true,
      bytes: new Uint8Array([1, 2, 3]),
      revision: {
        before: request['expectedRevision'],
        after: request['expectedRevision'] === 'rev-1'
          ? 'rev-2'
          : request['expectedRevision'] ? 'rev-3' : 'rev-1',
      },
      deck: { slides: [] },
    }));
    const guest = createGuest(
      8,
      'D:/tasks/one/deck.pptx',
      'slides',
      presentation,
    );
    bridge = createBridge();
    bridge.attach(guest.guest);
    const focusedPath = () => guest.guest.path;
    const { session } = await inspect(bridge, guest, focusedPath);

    const read = await bridge.execute(
      'read_slides',
      { session, program: "return deck.mutateEverything()" },
      focusedPath,
      new AbortController().signal,
    ) as Record<string, unknown>;
    expect(read).not.toHaveProperty('result.bytes');
    expect(JSON.stringify(read)).not.toContain('1,2,3');
    expect(read['revision']).toBe('rev-1');
    expect(presentation).toHaveBeenLastCalledWith(expect.objectContaining({
      program: "return deck.inspect({ level: 'elements' })",
      unsavedChanges: 'save',
    }));
    expect(presentation.mock.calls.at(-1)?.[0]).not.toHaveProperty(
      'expectedRevision',
    );

    const edit = await bridge.execute(
      'edit_slides',
      {
        session,
        revision: 'rev-1',
        program: "return deck.setText('e_1', 'new')",
      },
      focusedPath,
      new AbortController().signal,
    ) as Record<string, unknown>;
    expect(edit['revision']).toBe('rev-2');
    expect(JSON.stringify(edit)).not.toContain('1,2,3');
    expect(presentation).toHaveBeenLastCalledWith(expect.objectContaining({
      expectedRevision: 'rev-1',
      unsavedChanges: 'save',
    }));

    const composed = await bridge.execute(
      'compose_slides',
      {
        session,
        revision: 'rev-2',
        presentation: {
          mode: 'replace',
          theme: { preset: 'editorial' },
          slides: [
            {
              layout: 'cover',
              title: '季度复盘',
              subtitle: '用结论推动下一步行动',
            },
            {
              layout: 'chart',
              title: '关键指标持续改善',
              chart: {
                kind: 'line',
                categories: ['Q1', 'Q2', 'Q3'],
                series: [{ name: '完成率', values: [62, 76, 91] }],
                showValues: true,
              },
            },
          ],
        },
      },
      focusedPath,
      new AbortController().signal,
    ) as Record<string, unknown>;
    expect(composed['revision']).toBe('rev-3');
    expect(composed['composition']).toEqual({
      mode: 'replace',
      slideCount: 2,
      layouts: ['cover', 'chart'],
    });
    expect(JSON.stringify(composed)).not.toContain('1,2,3');
    expect(presentation).toHaveBeenLastCalledWith(expect.objectContaining({
      expectedRevision: 'rev-2',
      unsavedChanges: 'save',
      program: expect.stringContaining('slide0.setBackground'),
    }));
  });

  it('rejects Word image paths outside the current task directory', async () => {
    const guest = createGuest(9, 'D:/tasks/one/plan.docx');
    bridge = createBridge();
    bridge.attach(guest.guest);
    announceReady(guest);
    const focusedPath = () => guest.guest.path;
    const { session } = await inspect(bridge, guest, focusedPath);

    const read = bridge.execute(
      'read_document',
      { session },
      focusedPath,
      new AbortController().signal,
    );
    respond(guest, await nextCommand(guest), { text: 'content' });
    const { revision } = await read as { revision: string };

    const edit = bridge.execute(
      'edit_document',
      {
        session,
        revision,
        operation: 'insert_picture',
        url: resolve('D:/outside/private.png'),
      },
      focusedPath,
      new AbortController().signal,
    );
    const staleCheck = await nextCommand(guest);
    expect(staleCheck.command).toBe('read_document');
    respond(guest, staleCheck, { text: 'content' });

    await expect(edit).rejects.toThrow('当前任务目录内');
    expect(guest.commands).toHaveLength(0);
  });
});
