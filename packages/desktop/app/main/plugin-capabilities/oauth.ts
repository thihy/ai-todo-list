import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { PluginOAuth2Capability, PluginOAuth2TokenRecord } from '@ai-todo/contracts';
import type { SettingsStore } from '../settings/store';

export interface PluginCredentialPersistence {
  get(key: string): PluginOAuth2TokenRecord | null;
  set(key: string, record: PluginOAuth2TokenRecord | null): void;
}

export interface PluginOAuthService {
  key(pluginId: string, capabilityId: string): string;
  token(
    pluginId: string,
    capabilityId: string,
    capability?: PluginOAuth2Capability,
  ): Promise<string | null>;
  authorized(pluginId: string, capabilityId: string): boolean;
  expiresAt(pluginId: string, capabilityId: string): number | null | undefined;
  authorize(
    pluginId: string,
    capabilityId: string,
    capability: PluginOAuth2Capability,
  ): Promise<PluginOAuth2TokenRecord>;
  logout(pluginId: string, capabilityId: string): void;
  subscribe(listener: () => void): () => void;
}

interface FetchLike {
  (url: string | URL, init?: RequestInit): Promise<{
    ok: boolean;
    status: number;
    text(): Promise<string>;
    json(): Promise<unknown>;
  }>;
}

interface OAuthServiceOptions {
  persistence: PluginCredentialPersistence;
  openExternal?: (url: string) => void | Promise<void>;
  fetch?: FetchLike;
  now?: () => number;
  callbackTimeoutMs?: number;
}

const CALLBACK_TIMEOUT_MS = 5 * 60 * 1000;

function isLocalHttpUrl(url: URL): boolean {
  return url.hostname === 'localhost' || url.hostname === '127.0.0.1';
}

export function settingsPluginCredentialPersistence(
  settings: SettingsStore,
): PluginCredentialPersistence {
  return {
    get(key) {
      return settings.get().pluginCredentials[key] ?? null;
    },
    set(key, record) {
      const current = settings.get().pluginCredentials;
      const next = { ...current };
      if (record) next[key] = record;
      else delete next[key];
      settings.patch({ pluginCredentials: next });
    },
  };
}

export function createPluginOAuthService(options: OAuthServiceOptions): PluginOAuthService {
  const {
    persistence,
    openExternal = () => undefined,
    fetch = globalThis.fetch,
    now = () => Date.now(),
    callbackTimeoutMs = CALLBACK_TIMEOUT_MS,
  } = options;
  const listeners = new Set<() => void>();

  const key = (pluginId: string, capabilityId: string): string =>
    `${pluginId}:${capabilityId}`;

  const emitChange = (): void => {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // Credential changes should not let one UI observer break another.
      }
    }
  };

  const record = (pluginId: string, capabilityId: string): PluginOAuth2TokenRecord | null =>
    persistence.get(key(pluginId, capabilityId));

  const valid = (value: PluginOAuth2TokenRecord | null): boolean =>
    !!value?.accessToken && (!value.expiresAt || value.expiresAt > now());

  const exchange = async (
    capability: PluginOAuth2Capability,
    body: Record<string, string>,
  ): Promise<PluginOAuth2TokenRecord> => {
    const response = await fetch(capability.tokenUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body: new URLSearchParams({
        client_id: capability.clientId,
        ...(capability.clientSecret ? { client_secret: capability.clientSecret } : {}),
        ...body,
      }),
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 300);
      throw new Error(`OAuth token exchange failed (${response.status}): ${detail}`);
    }
    const raw = await response.json();
    if (!raw || typeof raw !== 'object' || typeof (raw as { access_token?: unknown }).access_token !== 'string') {
      throw new Error('OAuth token response did not contain access_token');
    }
    const token = raw as {
      access_token: string;
      refresh_token?: unknown;
      scope?: unknown;
      expires_in?: unknown;
    };
    const expiresIn = typeof token.expires_in === 'number' && Number.isFinite(token.expires_in)
      ? Math.max(0, Math.floor(token.expires_in * 1000))
      : null;
    return {
      accessToken: token.access_token,
      ...(typeof token.refresh_token === 'string' && token.refresh_token
        ? { refreshToken: token.refresh_token }
        : {}),
      ...(typeof token.scope === 'string' && token.scope ? { scope: token.scope } : {}),
      ...(expiresIn !== null ? { expiresAt: now() + expiresIn } : {}),
    };
  };

  return {
    key,
    authorized(pluginId, capabilityId) {
      const current = record(pluginId, capabilityId);
      return !!current?.accessToken && (!current.expiresAt || current.expiresAt > now() || !!current.refreshToken);
    },
    expiresAt(pluginId, capabilityId) {
      return record(pluginId, capabilityId)?.expiresAt ?? null;
    },
    async token(pluginId, capabilityId, capability) {
      const current = record(pluginId, capabilityId);
      if (valid(current)) return current!.accessToken;
      if (!current?.refreshToken || !capability) return null;
      const token = await exchange(capability, {
        grant_type: 'refresh_token',
        refresh_token: current.refreshToken,
      });
      persistence.set(key(pluginId, capabilityId), token);
      emitChange();
      return token.accessToken;
    },
    authorize(pluginId, capabilityId, capability) {
      return new Promise<PluginOAuth2TokenRecord>((resolve, reject) => {
        const authorizationUrl = new URL(capability.authorizationUrl);
        const tokenUrl = new URL(capability.tokenUrl);
        if (
          (authorizationUrl.protocol !== 'https:' && !isLocalHttpUrl(authorizationUrl)) ||
          (tokenUrl.protocol !== 'https:' && !isLocalHttpUrl(tokenUrl))
        ) {
          reject(new Error('OAuth capability endpoints must use HTTPS (localhost HTTP is allowed)'));
          return;
        }
        if (!capability.clientId || capability.scopes.length === 0) {
          reject(new Error('OAuth capability requires clientId and at least one scope'));
          return;
        }

        const state = randomUUID();
        const codeVerifier = randomBytes(32).toString('base64url');
        const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
        let resolveCode: (code: string) => void = () => undefined;
        let rejectCode: (error: Error) => void = () => undefined;
        const callbackPromise = new Promise<string>((codeResolve, codeReject) => {
          resolveCode = codeResolve;
          rejectCode = codeReject;
        });
        const server = createServer((request, response) => {
          const requestUrl = new URL(request.url ?? '/', 'http://127.0.0.1');
          response.setHeader('content-type', 'text/html; charset=utf-8');
          if (requestUrl.pathname !== '/callback') {
            response.end('<!doctype html><meta charset="utf-8"><title>AI待办</title><p>正在等待授权结果…</p>');
            return;
          }
          const error = requestUrl.searchParams.get('error');
          if (error || requestUrl.searchParams.get('state') !== state) {
            response.end('<!doctype html><meta charset="utf-8"><title>AI待办</title><p>授权失败或已取消。</p>');
            rejectCode(new Error(error || 'OAuth state mismatch'));
            return;
          }
          const code = requestUrl.searchParams.get('code');
          if (!code) {
            response.end('<!doctype html><meta charset="utf-8"><title>AI待办</title><p>授权响应缺少 code。</p>');
            rejectCode(new Error('OAuth callback did not contain a code'));
            return;
          }
          response.end('<!doctype html><meta charset="utf-8"><title>AI待办</title><p>授权完成，可以关闭这个页面。</p>');
          resolveCode(code);
        });

        let active = true;
        const cleanup = (): void => {
          if (!active) return;
          active = false;
          clearTimeout(timer);
          server.close();
          server.unref();
        };
        const timer = setTimeout(() => {
          cleanup();
          reject(new Error('OAuth authorization timed out'));
          rejectCode(new Error('OAuth authorization timed out'));
        }, callbackTimeoutMs);
        server.once('error', error => {
          cleanup();
          reject(error);
          rejectCode(error instanceof Error ? error : new Error(String(error)));
        });

        server.listen(0, '127.0.0.1', async () => {
          const address = server.address();
          if (!address || typeof address !== 'object') {
            cleanup();
            reject(new Error('Could not start the OAuth callback server'));
            return;
          }
          const redirectUri = `http://127.0.0.1:${address.port}/callback`;
          authorizationUrl.searchParams.set('response_type', 'code');
          authorizationUrl.searchParams.set('client_id', capability.clientId);
          authorizationUrl.searchParams.set('redirect_uri', redirectUri);
          authorizationUrl.searchParams.set('scope', capability.scopes.join(' '));
          authorizationUrl.searchParams.set('state', state);
          authorizationUrl.searchParams.set('code_challenge', codeChallenge);
          authorizationUrl.searchParams.set('code_challenge_method', 'S256');
          try {
            await openExternal(authorizationUrl.href);
          } catch (error) {
            cleanup();
            reject(error instanceof Error ? error : new Error(String(error)));
          }
        });

        void (async () => {
          try {
            const code = await Promise.race([
              callbackPromise,
              new Promise<string>((_, callbackReject) => {
                server.once('close', () => callbackReject(new Error('OAuth callback server closed')));
              }),
            ]);
            const token = await exchange(capability, {
              grant_type: 'authorization_code',
              code,
              redirect_uri: `http://127.0.0.1:${(server.address() as { port: number }).port}/callback`,
              code_verifier: codeVerifier,
            });
            persistence.set(key(pluginId, capabilityId), token);
            emitChange();
            cleanup();
            resolve(token);
          } catch (error) {
            cleanup();
            reject(error instanceof Error ? error : new Error(String(error)));
          }
        })();
      });
    },
    logout(pluginId, capabilityId) {
      persistence.set(key(pluginId, capabilityId), null);
      emitChange();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
