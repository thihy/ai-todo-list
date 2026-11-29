import { randomUUID } from 'node:crypto';
import type {
  AppFocus,
  AppIpcDisposer,
  AppIpcEvent,
  AppIpcService,
  MindMapCanvasCommand,
  MindMapCanvasRegistration,
  MindMapCanvasResponse,
  MindMapProposal,
} from '@ai-todo/contracts';

type CanvasWebContents = AppIpcEvent['sender'] & {
  readonly send: (
    channel: string,
    payload: MindMapCanvasCommand,
  ) => void;
};

interface PendingResponse {
  readonly sender: CanvasWebContents;
  readonly editorId: string;
  readonly resolve: (result: MindMapCanvasResponse) => void;
  readonly reject: (error: Error) => void;
}

export interface MindMapCanvasDependencies {
  readonly ipc: AppIpcService;
  focus(): AppFocus | null;
}

export type MindMapToolDependencies = Pick<MindMapCanvasDependencies, 'focus'> & {
  readonly canvas: MindMapCanvasRuntime;
};

/**
 * Owns the renderer handshake for one Cordis plugin instance. Disposal rejects
 * pending requests and removes every response route owned by the plugin.
 */
export class MindMapCanvasRuntime {
  private readonly editors = new Map<
    string,
    { sender: CanvasWebContents; info: MindMapCanvasRegistration }
  >();
  private readonly pending = new Map<string, PendingResponse>();
  private handlersDispose: AppIpcDisposer | undefined;

  constructor(private readonly dependencies: MindMapCanvasDependencies) {}

  registerHandlers(): AppIpcDisposer {
    this.handlersDispose ??= this.dependencies.ipc.registerMany([
      {
        channel: 'document.mindMapCanvasRegister',
        handler: (event, request) => {
          const info = request as MindMapCanvasRegistration;
          const sender = (event as AppIpcEvent & {
            sender: CanvasWebContents;
          }).sender;
          const previous = this.editors.get(info.editorId);
          if (!previous || previous.sender === sender) {
            if (info.active) this.editors.set(info.editorId, { sender, info });
            else this.editors.delete(info.editorId);
          }
          return this.dependencies.ipc.ok(undefined);
        },
      },
      {
        channel: 'document.mindMapCanvasResponse',
        handler: (event, request) => {
          const result = request as MindMapCanvasResponse;
          const sender = (event as AppIpcEvent & {
            sender: CanvasWebContents;
          }).sender;
          const pending = this.pending.get(result.requestId);
          if (
            pending?.sender === sender &&
            pending.editorId === result.editorId
          ) {
            pending.resolve(result);
          }
          return this.dependencies.ipc.ok(undefined);
        },
      },
    ]);
    return this.handlersDispose;
  }

  async read(signal: AbortSignal) {
    return this.dispatch({ kind: 'context' }, signal);
  }

  async review(
    revision: string,
    proposal: MindMapProposal,
    signal: AbortSignal,
  ): Promise<void> {
    await this.dispatch({ kind: 'review', revision, proposal }, signal);
  }

  async dispose(): Promise<void> {
    const dispose = this.handlersDispose;
    this.handlersDispose = undefined;
    await dispose?.();
    for (const pending of this.pending.values()) {
      pending.reject(new Error('思维导图插件已卸载'));
    }
    this.pending.clear();
    this.editors.clear();
  }

  private focusedEditor() {
    const focus = this.dependencies.focus();
    for (const [id, editor] of this.editors) {
      if (editor.sender.isDestroyed()) this.editors.delete(id);
    }
    if (focus?.kind !== 'document' || focus.documentKind !== 'mindmap') {
      return undefined;
    }
    return [...this.editors.values()].reverse().find(({ info }) =>
      info.todoId === focus.todoId &&
      info.fileName === focus.documentFileName);
  }

  private async dispatch(
    command: { kind: 'context' } | {
      kind: 'review';
      revision: string;
      proposal: MindMapProposal;
    },
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    const editor = this.focusedEditor();
    if (!editor) throw new Error('请先打开要操作的思维导图。');
    const requestId = randomUUID();
    const editorId = editor.info.editorId;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let abort: (() => void) | undefined;
    try {
      const response = await new Promise<MindMapCanvasResponse>(
        (resolve, reject) => {
          this.pending.set(requestId, {
            sender: editor.sender,
            editorId,
            resolve,
            reject,
          });
          timeout = setTimeout(
            () => reject(new Error('导图未响应，请确认编辑器仍然打开。')),
            5_000,
          );
          abort = () => reject(signal.reason);
          signal.addEventListener('abort', abort, { once: true });
          const payload: MindMapCanvasCommand = {
            ...command,
            requestId,
            editorId,
          };
          editor.sender.send('app:mind-map-canvas', payload);
        },
      );
      if (!response.ok) throw new Error(response.error);
      return response.context;
    } finally {
      this.pending.delete(requestId);
      clearTimeout(timeout);
      if (abort) signal.removeEventListener('abort', abort);
    }
  }
}
