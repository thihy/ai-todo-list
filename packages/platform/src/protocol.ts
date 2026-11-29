import { join } from 'node:path';
import type { Protocol } from 'electron';

export interface PrivilegedSchemeAdapter {
  registerSchemesAsPrivileged(
    schemes: Parameters<Protocol['registerSchemesAsPrivileged']>[0],
  ): void;
}

export interface ApplicationProtocolOptions {
  readonly rendererRoot: string;
  readonly resolveAsset?: (relativePath: string) => string | null | undefined;
  readonly fetchFile: (path: string) => Promise<Response>;
}

export interface ApplicationProtocolHandle {
  unhandle(): void;
}

const NOT_FOUND = (): Response => new Response('not found', { status: 404 });

export function registerPrivilegedApplicationSchemes(
  protocol: PrivilegedSchemeAdapter,
  additionalSchemes: Parameters<Protocol['registerSchemesAsPrivileged']>[0] = [],
): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'app',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
      },
    },
    {
      scheme: 'attachment',
      privileges: {
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
      },
    },
    ...additionalSchemes,
  ]);
}

export function createApplicationProtocolHandler(
  options: ApplicationProtocolOptions,
): (request: Request) => Promise<Response> {
  return async request => {
    try {
      const url = new URL(request.url);
      const relativePath = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      if (
        relativePath.includes('\\') ||
        relativePath.includes(':') ||
        relativePath.split('/').some(part => part === '..')
      ) {
        return NOT_FOUND();
      }

      const resolved = options.resolveAsset?.(relativePath);
      if (resolved === null) return NOT_FOUND();
      return await options.fetchFile(
        resolved ?? join(options.rendererRoot, relativePath),
      );
    } catch {
      return NOT_FOUND();
    }
  };
}

export function installApplicationProtocol(
  protocol: Pick<Protocol, 'handle' | 'unhandle'>,
  options: ApplicationProtocolOptions,
): ApplicationProtocolHandle {
  const handler = createApplicationProtocolHandler(options);
  protocol.handle('app', handler);
  return {
    unhandle() {
      protocol.unhandle('app');
    },
  };
}
