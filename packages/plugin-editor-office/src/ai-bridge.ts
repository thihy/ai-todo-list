import { createHash, randomUUID } from 'node:crypto';
import {
  basename,
  dirname,
  isAbsolute,
  relative,
  resolve,
} from 'node:path';
import { fileURLToPath } from 'node:url';
import { ipcMain, type WebContents } from 'electron';
import { compilePowerPointDeck } from './powerpoint-deck.js';

export type OfficeFormat = 'word' | 'sheets' | 'slides';

export interface OfficeGuest {
  readonly contents: WebContents;
  readonly path: string;
  readonly kind: OfficeFormat;
  readonly presentation?: (request: Record<string, unknown>) => Promise<unknown>;
  readonly authorizeSave?: () => void | Promise<void>;
}

export interface OfficeToolExecutor {
  execute(
    command: OfficeToolCommand,
    input: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<unknown>;
}

export type OfficeToolCommand =
  | 'inspect'
  | 'read_document'
  | 'edit_document'
  | 'read_sheet'
  | 'edit_sheet'
  | 'read_slides'
  | 'edit_slides'
  | 'compose_slides'
  | 'save';

interface Receipt {
  requestId: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

interface Snapshot {
  revision: string;
  readCommand: 'read_document' | 'read_sheet' | 'read_slides';
  readInput: Record<string, unknown>;
}

interface Session {
  guest: OfficeGuest;
  snapshot?: Snapshot;
}

interface AttachedGuest {
  guest: OfficeGuest;
  sequence: number;
}

const MCP_TIMEOUT_MS = 65_000;
const READY_TIMEOUT_MS = 45_000;

function digest(result: unknown): string {
  return createHash('sha256').update(JSON.stringify(result) ?? 'null').digest('hex');
}

function payloadWithoutControlFields(
  input: Record<string, unknown>,
): Record<string, unknown> {
  const {
    session: _session,
    revision: _revision,
    operation: _operation,
    ...payload
  } = input;
  return payload;
}

function resultObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : { value };
}

function withoutBytes(value: unknown): Record<string, unknown> {
  const result = resultObject(value);
  const { bytes: _bytes, ...safe } = result;
  return safe;
}

function pathKey(path: string): string {
  const normalized = resolve(path);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function isWithinDirectory(root: string, candidate: string): boolean {
  const relativePath = relative(root, candidate);
  return relativePath === ''
    || (
      relativePath !== '..'
      && !relativePath.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`)
      && !isAbsolute(relativePath)
    );
}

function localPictureUrl(reference: string, documentPath: string): string {
  if (/^data:image\//i.test(reference)) return reference;
  if (/^[a-z][a-z\d+.-]*:/i.test(reference) && !/^[a-z]:[\\/]/i.test(reference)) {
    if (!reference.startsWith('file:')) {
      throw new Error('Word 图片只支持任务目录内的本地文件、file URL 或 data URL');
    }
  }
  const localPath = reference.startsWith('file:')
    ? fileURLToPath(reference)
    : reference;
  const root = dirname(resolve(documentPath));
  const candidate = resolve(root, localPath);
  if (!isWithinDirectory(root, candidate)) {
    throw new Error('Word 图片必须位于当前任务目录内');
  }
  return candidate;
}

function assertLocalPictureOps(
  ops: unknown[],
  documentPath: string,
): void {
  for (const value of ops) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const op = value as Record<string, unknown>;
    if (op['op'] !== 'insert_image' || typeof op['url'] !== 'string') continue;
    op['url'] = localPictureUrl(op['url'], documentPath);
  }
}

function throwPresentationFailure(result: Record<string, unknown>): void {
  if (result.ok === true) return;
  const error = result.error;
  if (error && typeof error === 'object') {
    const detail = error as Record<string, unknown>;
    throw new Error(
      [detail.code, detail.message]
        .filter(value => typeof value === 'string' && value)
        .join(': ') || 'Office 演示文稿操作失败',
    );
  }
  throw new Error('Office 演示文稿操作失败');
}

export interface OfficeToolBridgeOptions {
  ipcMain?: Pick<typeof ipcMain, 'on' | 'off'>;
}

export function createOfficeToolBridge(options: OfficeToolBridgeOptions = {}) {
  const officeIpc = options.ipcMain ?? ipcMain;
  const guests = new Map<number, AttachedGuest>();
  const ready = new Set<number>();
  const earlyReady = new Map<number, OfficeFormat>();
  const readyWaiters = new Map<number, Set<() => void>>();
  const pending = new Map<string, {
    webContentsId: number;
    finish: (receipt: Receipt) => void;
  }>();
  const sessions = new Map<string, Session>();
  const queues = new Map<number, Promise<unknown>>();
  const unsubscribers: (() => void)[] = [];
  let nextSequence = 0;
  let disposed = false;

  const signalReady = (webContentsId: number) => {
    // The renderer can announce readiness before did-attach-webview reaches
    // the bridge. Keeping that early signal closes the otherwise permanent
    // startup race once the guest is registered.
    ready.add(webContentsId);
    const waiters = readyWaiters.get(webContentsId);
    readyWaiters.delete(webContentsId);
    for (const resolve of waiters ?? []) resolve();
  };

  for (const [kind, prefix] of [['word', 'docs'], ['sheets', 'sheets']] as const) {
    const announce = (event: Electron.IpcMainEvent) => {
      const attachedKind = guests.get(event.sender.id)?.guest.kind;
      if (attachedKind === kind) {
        signalReady(event.sender.id);
      } else if (!attachedKind) {
        // Readiness can arrive between webview creation and did-attach-webview.
        // Remember the channel-specific signal so attach() can consume it.
        earlyReady.set(event.sender.id, kind);
      }
    };
    const receive = (event: Electron.IpcMainEvent, receipt: Receipt) => {
      if (!receipt || typeof receipt.requestId !== 'string') return;
      const call = pending.get(receipt.requestId);
      if (call?.webContentsId === event.sender.id) call.finish(receipt);
    };
    officeIpc.on(`${prefix}:mcp-ready`, announce);
    officeIpc.on(`${prefix}:mcp-result`, receive);
    unsubscribers.push(() => {
      officeIpc.off(`${prefix}:mcp-ready`, announce);
      officeIpc.off(`${prefix}:mcp-result`, receive);
    });
  }

  const assertActive = () => {
    if (disposed) throw new Error('Office 工具已关闭');
  };

  const waitUntilReady = (
    guest: OfficeGuest,
    signal: AbortSignal,
  ): Promise<void> => {
    assertActive();
    signal.throwIfAborted();
    const id = guest.contents.id;
    if (ready.has(id)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        const waiters = readyWaiters.get(id);
        waiters?.delete(done);
        if (waiters?.size === 0) readyWaiters.delete(id);
      };
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve();
      };
      const done = () => finish();
      const abort = () => finish(
        signal.reason instanceof Error
          ? signal.reason
          : new Error(String(signal.reason ?? 'Office 操作已取消')),
      );
      const timer = setTimeout(() => finish(
        new Error('Office 编辑器尚未就绪，请稍后重试。'),
      ), READY_TIMEOUT_MS);
      signal.addEventListener('abort', abort, { once: true });
      const waiters = readyWaiters.get(id) ?? new Set<() => void>();
      waiters.add(done);
      readyWaiters.set(id, waiters);
    });
  };

  const send = async (
    guest: OfficeGuest,
    command: string,
    payload: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<unknown> => {
    await waitUntilReady(guest, signal);
    signal.throwIfAborted();
    assertActive();
    const requestId = randomUUID();
    const id = guest.contents.id;
    const prefix = guest.kind === 'word' ? 'docs' : 'sheets';
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (receipt: Receipt) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        pending.delete(requestId);
        if (receipt.ok) resolve(receipt.result);
        else reject(new Error(receipt.error || 'Office 编辑操作失败'));
      };
      const abort = () => finish({
        requestId,
        ok: false,
        error: 'Office 操作已取消',
      });
      const timer = setTimeout(() => finish({
        requestId,
        ok: false,
        error: 'Office 编辑器响应超时。请重新读取，确认操作是否已生效。',
      }), MCP_TIMEOUT_MS);
      signal.addEventListener('abort', abort, { once: true });
      pending.set(requestId, { webContentsId: id, finish });
      try {
        guest.contents.send(`${prefix}:mcp-command`, {
          requestId,
          command,
          payload,
        });
      } catch (cause) {
        finish({
          requestId,
          ok: false,
          error: cause instanceof Error ? cause.message : String(cause),
        });
      }
    });
  };

  const currentGuest = (focusedPath: () => string | undefined): OfficeGuest | undefined => {
    const path = focusedPath();
    if (!path) return undefined;
    const key = pathKey(path);
    return [...guests.values()]
      .filter(item =>
        !item.guest.contents.isDestroyed() &&
        pathKey(item.guest.path) === key)
      .sort((left, right) => right.sequence - left.sequence)[0]
      ?.guest;
  };

  const bind = (
    guest: OfficeGuest,
    session: string,
    current: () => OfficeGuest | undefined,
  ): Session => {
    assertActive();
    const bound = sessions.get(session);
    if (!bound || bound.guest !== guest || current() !== guest) {
      throw new Error('Office 文档会话已切换，请重新检查当前文档');
    }
    return bound;
  };

  const readWord = async (
    guest: OfficeGuest,
    session: string,
    signal: AbortSignal,
    current?: () => OfficeGuest | undefined,
  ) => {
    const content = await send(guest, 'read_document', {}, signal);
    signal.throwIfAborted();
    if (
      (current && current() !== guest)
      || sessions.get(session)?.guest !== guest
    ) {
      throw new Error('Office 文档会话已切换，请重新检查当前文档');
    }
    const revision = digest(content);
    sessions.get(session)!.snapshot = {
      revision,
      readCommand: 'read_document',
      readInput: {},
    };
    return { revision, content };
  };

  const readSheet = async (
    guest: OfficeGuest,
    session: string,
    input: Record<string, unknown>,
    signal: AbortSignal,
    current?: () => OfficeGuest | undefined,
  ) => {
    const readInput = {
      ...(Array.isArray(input.addresses) ? { addresses: input.addresses } : {}),
      ...(typeof input.sheet === 'string' ? { sheet: input.sheet } : {}),
      ...(typeof input.sheetId === 'string' ? { sheetId: input.sheetId } : {}),
    };
    const content = await send(guest, 'read_sheet', readInput, signal);
    signal.throwIfAborted();
    if (
      (current && current() !== guest)
      || sessions.get(session)?.guest !== guest
    ) {
      throw new Error('Office 文档会话已切换，请重新检查当前文档');
    }
    const revision = digest(content);
    sessions.get(session)!.snapshot = {
      revision,
      readCommand: 'read_sheet',
      readInput,
    };
    return { revision, content };
  };

  const refreshWordSnapshot = async (
    guest: OfficeGuest,
    session: string,
    signal: AbortSignal,
    isCurrent: () => OfficeGuest | undefined,
  ) => {
    const sessionState = sessions.get(session);
    if (!sessionState?.snapshot) return undefined;
    return readWord(guest, session, signal, isCurrent);
  };

  const refreshSheetSnapshot = async (
    guest: OfficeGuest,
    session: string,
    signal: AbortSignal,
    isCurrent: () => OfficeGuest | undefined,
  ) => {
    const sessionState = sessions.get(session);
    if (!sessionState?.snapshot) return undefined;
    return readSheet(
      guest,
      session,
      sessionState.snapshot.readInput,
      signal,
      isCurrent,
    );
  };

  const executeForGuest = async (
    guest: OfficeGuest,
    command: OfficeToolCommand,
    input: Record<string, unknown>,
    focusedPath: () => string | undefined,
    signal: AbortSignal,
  ): Promise<unknown> => {
    assertActive();
    signal.throwIfAborted();
    const current = () => currentGuest(focusedPath);
    if (current() !== guest) {
      throw new Error('Office 文档已切换，请重新检查当前文档');
    }

    if (command === 'inspect') {
      const existing = [...sessions.entries()]
        .find(([, value]) => value.guest === guest)?.[0];
      const session = existing ?? randomUUID();
      if (!existing) sessions.set(session, { guest });
      return {
        session,
        format: guest.kind,
        fileName: basename(guest.path),
        revision: sessions.get(session)?.snapshot?.revision ?? null,
      };
    }

    const session = typeof input.session === 'string' ? input.session : '';
    if (!session) throw new Error('请先调用 office_inspect 获取当前文档会话');
    const bound = bind(guest, session, current);

    if (guest.kind === 'slides') {
      if (!guest.presentation) throw new Error('PPT 编辑器尚未就绪');
      if (command === 'read_slides') {
        const program = "return deck.inspect({ level: 'elements' })";
        const result = withoutBytes(await guest.presentation({
          startFrom: 'current',
          program,
          unsavedChanges: 'save',
        }));
        signal.throwIfAborted();
        throwPresentationFailure(result);
        const revision = resultObject(result.revision).after;
        const currentRevision = typeof revision === 'string'
          ? revision
          : bound.snapshot?.revision;
        if (typeof currentRevision === 'string') {
          bound.snapshot = {
            revision: currentRevision,
            readCommand: 'read_slides',
            readInput: { program },
          };
        } else {
          bound.snapshot = undefined;
        }
        return {
          revision: currentRevision ?? null,
          persistedBeforeRead: true,
          ...(currentRevision ? {} : { rereadRequired: true }),
          result,
        };
      }
      if (command !== 'edit_slides' && command !== 'compose_slides') {
        throw new Error('该工具不适用于当前 Office 文档格式');
      }
      const revision = typeof input.revision === 'string' ? input.revision : '';
      if (!revision || bound.snapshot?.revision !== revision) {
        throw new Error('PPT 内容已变化，请先重新读取当前演示文稿');
      }
      const compiled = command === 'compose_slides'
        ? compilePowerPointDeck(input.presentation)
        : undefined;
      const program = compiled?.program
        ?? (typeof input.program === 'string' ? input.program.trim() : '');
      if (!program) throw new Error('edit_slides 需要 program');
      if (current() !== guest) {
        throw new Error('Office 文档已切换，请重新检查当前文档');
      }
      const result = withoutBytes(await guest.presentation({
        startFrom: 'current',
        program,
        expectedRevision: revision,
        unsavedChanges: 'save',
      }));
      signal.throwIfAborted();
      throwPresentationFailure(result);
      const resultRevision = resultObject(result.revision);
      const nextRevision = typeof resultRevision.after === 'string'
        ? resultRevision.after
        : undefined;
      if (nextRevision) {
        bound.snapshot = {
          revision: nextRevision,
          readCommand: 'read_slides',
          readInput: { program: "return deck.inspect({ level: 'elements' })" },
        };
      } else {
        bound.snapshot = undefined;
      }
      return {
        revision: nextRevision ?? null,
        ...(nextRevision ? {} : { rereadRequired: true }),
        ...(compiled
          ? {
              composition: {
                mode: compiled.mode,
                slideCount: compiled.slideCount,
                layouts: compiled.layouts,
              },
            }
          : {}),
        result,
      };
    }

    if (guest.kind === 'word') {
      if (command === 'read_document') {
        return readWord(guest, session, signal, current);
      }
      if (command === 'save') {
        if (current() !== guest) {
          throw new Error('Office 文档已切换，请重新检查当前文档');
        }
        const saved = await send(guest, 'save_document', {
          path: guest.path,
          overwrite: true,
        }, signal);
        let refresh;
        try {
          refresh = await refreshWordSnapshot(guest, session, signal, current);
        } catch (error) {
          return {
            result: saved,
            revision: null,
            rereadRequired: true,
            warning: `文档已保存，但刷新版本失败：${
              error instanceof Error ? error.message : String(error)
            }`,
          };
        }
        return {
          result: saved,
          ...(refresh ? { revision: refresh.revision } : {}),
        };
      }
      if (command !== 'edit_document') {
        throw new Error('该工具不适用于当前 Office 文档格式');
      }
      const revision = typeof input.revision === 'string' ? input.revision : '';
      if (!revision || bound.snapshot?.revision !== revision) {
        throw new Error('Word 文档内容已变化，请先重新读取当前文档');
      }
      const snapshot = bound.snapshot;
      const latest = await send(
        guest,
        snapshot.readCommand,
        snapshot.readInput,
        signal,
      );
      if (digest(latest) !== revision) {
        throw new Error('Word 文档内容已变化，请先重新读取当前文档');
      }
      const operation = input.operation;
      const supported = ['insert_content', 'replace_blocks', 'apply_ops', 'insert_picture'];
      if (typeof operation !== 'string' || !supported.includes(operation)) {
        throw new Error('不支持的 Word 编辑操作');
      }
      const payload = payloadWithoutControlFields(input);
      if (typeof payload['url'] === 'string') {
        payload['url'] = localPictureUrl(payload['url'], guest.path);
      }
      if (operation === 'apply_ops' && Array.isArray(payload['ops'])) {
        assertLocalPictureOps(payload['ops'], guest.path);
      }
      if (current() !== guest) {
        throw new Error('Office 文档已切换，请重新检查当前文档');
      }
      const result = await send(
        guest,
        operation === 'apply_ops' ? 'apply_ops' : operation,
        payload,
        signal,
      );
      let refresh;
      if (input.dryRun !== true) {
        try {
          refresh = await refreshWordSnapshot(guest, session, signal, current);
        } catch (error) {
          return {
            result,
            revision: null,
            rereadRequired: true,
            warning: `Word 编辑已提交，但刷新版本失败：${
              error instanceof Error ? error.message : String(error)
            }`,
          };
        }
      }
      return {
        result,
        ...(refresh ? { revision: refresh.revision } : { revision }),
      };
    }

    if (command === 'read_sheet') {
      return readSheet(guest, session, input, signal, current);
    }
    if (command === 'save') {
      if (current() !== guest) {
        throw new Error('Office 文档已切换，请重新检查当前文档');
      }
      if (guest.kind === 'sheets') {
        if (!guest.authorizeSave) {
          throw new Error('Excel 编辑器尚未提供保存授权');
        }
        await guest.authorizeSave();
        signal.throwIfAborted();
        if (current() !== guest) {
          throw new Error('Office 文档已切换，请重新检查当前文档');
        }
      }
      const saved = await send(guest, 'save_sheet', {
        path: guest.path,
        overwrite: true,
      }, signal);
      let refresh;
      try {
        refresh = await refreshSheetSnapshot(guest, session, signal, current);
      } catch (error) {
        return {
          result: saved,
          revision: null,
          rereadRequired: true,
          warning: `工作簿已保存，但刷新版本失败：${
            error instanceof Error ? error.message : String(error)
          }`,
        };
      }
      return {
        result: saved,
        ...(refresh ? { revision: refresh.revision } : {}),
      };
    }
    if (command !== 'edit_sheet') {
      throw new Error('该工具不适用于当前 Office 文档格式');
    }
    const revision = typeof input.revision === 'string' ? input.revision : '';
    if (!revision || bound.snapshot?.revision !== revision) {
      throw new Error('Excel 工作簿内容已变化，请先重新读取当前工作簿');
    }
    const snapshot = bound.snapshot;
    const latest = await send(
      guest,
      snapshot.readCommand,
      snapshot.readInput,
      signal,
    );
    if (digest(latest) !== revision) {
      throw new Error('Excel 工作簿内容已变化，请先重新读取当前工作簿');
    }
    if (!Array.isArray(input.ops) || input.ops.length === 0) {
      throw new Error('Excel 编辑需要非空 ops 数组');
    }
    if (current() !== guest) {
      throw new Error('Office 文档已切换，请重新检查当前文档');
    }
    const result = await send(guest, 'apply_ops', {
      ops: input.ops,
      ...(input.dryRun === true ? { dryRun: true } : {}),
    }, signal);
    let refresh;
    if (input.dryRun !== true) {
      try {
        refresh = await refreshSheetSnapshot(guest, session, signal, current);
      } catch (error) {
        return {
          result,
          revision: null,
          rereadRequired: true,
          warning: `Excel 编辑已提交，但刷新版本失败：${
            error instanceof Error ? error.message : String(error)
          }`,
        };
      }
    }
    return {
      result,
      ...(refresh ? { revision: refresh.revision } : { revision }),
    };
  };

  return {
    attach(guest: OfficeGuest) {
      assertActive();
      const id = guest.contents.id;
      const existing = guests.get(id)?.guest;
      if (existing && existing !== guest) {
        ready.delete(id);
        for (const [session, value] of sessions) {
          if (value.guest === existing) sessions.delete(session);
        }
      }
      guests.set(id, { guest, sequence: ++nextSequence });
      if (earlyReady.get(id) === guest.kind) {
        ready.add(id);
      }
      earlyReady.delete(id);
      guest.contents.once('destroyed', () => {
        guests.delete(id);
        ready.delete(id);
        earlyReady.delete(id);
        readyWaiters.delete(id);
        for (const [session, value] of sessions) {
          if (value.guest === guest) sessions.delete(session);
        }
        for (const [requestId, call] of pending) {
          if (call.webContentsId === id) {
            call.finish({
              requestId,
              ok: false,
              error: 'Office 文档已关闭',
            });
          }
        }
      });
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      for (const unsubscribe of unsubscribers) unsubscribe();
      for (const [requestId, call] of pending) {
        call.finish({
          requestId,
          ok: false,
          error: 'Office 工具已关闭',
        });
      }
      guests.clear();
      ready.clear();
      earlyReady.clear();
      readyWaiters.clear();
      sessions.clear();
      queues.clear();
    },

    execute(
      command: OfficeToolCommand,
      input: Record<string, unknown>,
      focusedPath: () => string | undefined,
      signal: AbortSignal,
    ): Promise<unknown> {
      assertActive();
      signal.throwIfAborted();
      const guest = currentGuest(focusedPath);
      if (!guest) {
        return Promise.reject(new Error('请先打开要操作的 Word、Excel 或 PPT 文档'));
      }
      const previous = queues.get(guest.contents.id) ?? Promise.resolve();
      const next = previous.then(() => executeForGuest(
        guest,
        command,
        input,
        focusedPath,
        signal,
      ));
      const queued = next.catch(() => undefined);
      queues.set(guest.contents.id, queued);
      void queued.finally(() => {
        if (queues.get(guest.contents.id) === queued) {
          queues.delete(guest.contents.id);
        }
      });
      return next;
    },
  };
}

export type OfficeToolBridge = ReturnType<typeof createOfficeToolBridge>;
