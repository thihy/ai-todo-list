// Centralised IPC handler registration. The protocol schema declares channel
// names; the contribution registry owns live handler availability.

import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import {
  createRequestHandlerRegistry,
  type ContributionDisposer,
  type ContributionEntry,
} from '@ai-todo/kernel';
import type {
  AppIpcService,
  AppIpcSuccess,
  AppIpcFailure,
} from '@ai-todo/contracts';
import { isDeclaredChannel } from '../../shared/channels';
import type { IpcChannelName, IpcRequest, IpcResponse, IpcResult } from '../../shared/ipc-schema';
import { logger } from '../logger';

export type IpcHandler<C extends IpcChannelName> = (
  event: IpcMainInvokeEvent,
  req: IpcRequest<C>,
) => Promise<IpcResponse<C>> | IpcResponse<C>;

type IpcHandlerMap = {
  [C in IpcChannelName]: IpcHandler<C>;
};

export type IpcHandlerContribution = ContributionEntry<IpcHandlerMap>;

const handlers = createRequestHandlerRegistry<IpcHandlerMap>();
let contributionCollector: IpcHandlerContribution[] | null = null;

function assertDeclaredChannel(channel: string): asserts channel is IpcChannelName {
  if (!isDeclaredChannel(channel)) {
    throw new Error(`register: unknown_channel ${channel}`);
  }
}

export function register<C extends IpcChannelName>(
  channel: C,
  handler: IpcHandler<C>,
): ContributionDisposer {
  assertDeclaredChannel(channel);
  if (contributionCollector) {
    contributionCollector.push({
      id: channel,
      value: handler,
    } as unknown as IpcHandlerContribution);
    return async () => undefined;
  }
  return handlers.register(channel, handler as IpcHandlerMap[C]);
}

/**
 * Capture synchronous handler installers as one atomic contribution batch.
 * Existing handler modules can keep their focused signatures while the
 * composition root commits all core channels through one transaction.
 */
export function collectIpcHandlerContributions(
  install: () => void,
): readonly IpcHandlerContribution[] {
  if (contributionCollector) {
    throw new Error('IPC contribution collection is already active');
  }
  const contributions: IpcHandlerContribution[] = [];
  contributionCollector = contributions;
  try {
    install();
    return contributions;
  } finally {
    contributionCollector = null;
  }
}

export function registerHandlers(
  contributions: readonly IpcHandlerContribution[],
): ContributionDisposer {
  for (const contribution of contributions) {
    assertDeclaredChannel(contribution.id);
  }
  return handlers.registerMany(contributions);
}

export function isChannelAvailable(channel: string): channel is IpcChannelName {
  return isDeclaredChannel(channel) && handlers.has(channel);
}

export function activeChannels(): readonly IpcChannelName[] {
  return handlers.activeIds();
}

export function createIpcService(): AppIpcService {
  return {
    register(channel, handler) {
      return register(
        channel as IpcChannelName,
        handler as IpcHandler<IpcChannelName>,
      );
    },
    registerMany(entries) {
      const contributions = entries.map(entry => {
        assertDeclaredChannel(entry.channel);
        return {
          id: entry.channel,
          value: entry.handler,
        } as IpcHandlerContribution;
      });
      return handlers.registerMany(contributions);
    },
    ok<T>(data: T): AppIpcSuccess<T> {
      return { ok: true, data };
    },
    fail(code: string, message: string): AppIpcFailure {
      return { ok: false, code, message };
    },
    activeChannels,
  };
}

function ok<T>(data: T): IpcResult<T> {
  return { ok: true, data };
}

function fail(code: string, message: string): IpcResult<never> {
  return { ok: false, code, message };
}

export function installRouter(): void {
  ipcMain.handle('__todo_router__', routeRequest);
}

export async function routeRequest(
  event: IpcMainInvokeEvent,
  channel: string,
  payload: unknown,
): Promise<IpcResult<unknown>> {
  if (!isDeclaredChannel(channel)) {
    logger.warn(`unknown_channel rejected: ${channel}`);
    return fail('unknown_channel', `Channel not declared: ${channel}`);
  }

  // Capture the handler once. A contribution unload after this point does not
  // interrupt an in-flight request; it only prevents new requests from
  // resolving the handler.
  const handler = handlers.get(channel) as IpcHandler<IpcChannelName> | undefined;
  if (!handler) {
    return fail('no_handler', `Channel declared but no handler: ${channel}`);
  }

  try {
    return await handler(event, payload as IpcRequest<IpcChannelName>);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error(`handler error on ${channel}: ${message}`);
    return fail('handler_error', message);
  }
}

export function okResult<T>(data: T): IpcResult<T> {
  return ok(data);
}
export function failResult(code: string, message: string): IpcResult<never> {
  return fail(code, message);
}
