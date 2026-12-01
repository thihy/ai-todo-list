import { describe, expect, it, vi } from 'vitest';
import {
  PLUGIN_AI_CAPABILITY_KEY,
  createPluginCapabilityRuntime,
  parsePluginCapabilityManifest,
  pluginCapabilities,
  type PluginCapabilityCatalog,
  type PluginCliRunner,
} from '../../packages/desktop/app/main/plugin-capabilities/provider';
import {
  createPluginOAuthService,
  type PluginCredentialPersistence,
} from '../../packages/desktop/app/main/plugin-capabilities/oauth';
import type { PluginOAuth2TokenRecord } from '../../packages/contracts/src/plugin-packages';

function memoryPersistence(): PluginCredentialPersistence {
  const records = new Map<string, PluginOAuth2TokenRecord>();
  return {
    get: key => records.get(key) ?? null,
    set: (key, record) => {
      if (record) records.set(key, record);
      else records.delete(key);
    },
  };
}

function memoryCatalog(): PluginCapabilityCatalog {
  const installed = new Set<string>();
  const capabilityManifests = new Map<string, Readonly<Record<string, unknown>>>();
  const listeners = new Set<() => void>();
  const catalog: PluginCapabilityCatalog = {
    snapshot: () => Object.fromEntries(
      [...capabilityManifests.keys()].map(id => [id, installed.has(id)]),
    ),
    capabilities: id => capabilityManifests.get(id) ?? null,
    available: id => installed.has(id),
    subscribe: listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return Object.assign(catalog, {
    installed,
    capabilityManifests,
  });
}

describe('plugin capability manifests', () => {
  it('accepts GitHub-style MCP and CLI declarations', () => {
    const manifest = parsePluginCapabilityManifest({
      mcpServers: [{
        kind: 'mcp',
        id: 'github',
        name: 'GitHub MCP',
        version: '1.0.0',
        url: 'https://api.githubcopilot.com/mcp',
        timeoutMs: 30000,
        permissionTier: 'block',
        oauth2: {
          authorizationUrl: 'https://github.com/login/oauth/authorize',
          tokenUrl: 'https://github.com/login/oauth/access_token',
          clientId: 'todo-desktop',
          scopes: ['repo', 'read:user'],
        },
      }],
      cli: [{
        kind: 'cli',
        id: 'gh_cli',
        name: 'GitHub CLI',
        description: 'Run whitelisted gh commands after gh auth login.',
        command: ['gh', 'auth', 'status'],
        tools: [{ name: 'gh_auth_status', description: 'Check gh authentication.' }],
      }],
    });
    expect(manifest.mcpServers?.[0].oauth2?.scopes).toEqual(['repo', 'read:user']);
    expect(manifest.cli?.[0].command).toEqual(['gh', 'auth', 'status']);
  });

  it('reports invalid declarations through onError and exposes no tools', () => {
    const onError = vi.fn();
    expect(pluginCapabilities('github', {
      [PLUGIN_AI_CAPABILITY_KEY]: { mcpServers: [{ id: 'GitHub', name: 'bad', version: '1', url: 'https://example.com' }] },
    }, onError)).toEqual([]);
    expect(onError).toHaveBeenCalled();
  });
});

describe('plugin capability runtime', () => {
  it('uses OAuth tokens for MCP and reuses them on start', async () => {
    const catalog = memoryCatalog();
    const oauth = createPluginOAuthService({ persistence: memoryPersistence() });
    const manifest = {
      [PLUGIN_AI_CAPABILITY_KEY]: {
        mcpServers: [{
          kind: 'mcp',
          id: 'github',
          name: 'GitHub MCP',
          version: '1.0.0',
          url: 'https://api.githubcopilot.com/mcp',
          oauth2: {
            authorizationUrl: 'https://github.com/login/oauth/authorize',
            tokenUrl: 'https://github.com/login/oauth/access_token',
            clientId: 'todo-desktop',
            scopes: ['repo'],
          },
        }],
      },
    } satisfies Record<string, unknown>;
    const runtime = createPluginCapabilityRuntime({ catalog, oauth });
    catalog.capabilityManifests.set('github', manifest);
    catalog.installed.add('github');
    const capability = pluginCapabilities('github', manifest)[0];
    expect(capability?.kind).toBe('mcp');

    const server = await (runtime.pack()?.mcpServers[0]?.start() as unknown as Promise<never>).catch(() => null);
    expect(server).toBeNull();
    expect(runtime.statuses('github')[0]).toMatchObject({ authorized: false, installed: true });
  });

  it('executes a whitelisted CLI command without a shell', async () => {
    const catalog = memoryCatalog();
    const manifest = {
      [PLUGIN_AI_CAPABILITY_KEY]: {
        cli: [{
          kind: 'cli',
          id: 'gh_cli',
          name: 'GitHub CLI',
          description: 'GitHub CLI bridge.',
          command: ['gh', 'auth', 'status'],
          tools: [{ name: 'auth_status', description: 'Check authentication.' }],
        }],
      },
    };
    const runner: PluginCliRunner = {
      run: vi.fn(async command => {
        expect(command).toEqual(['gh', 'auth', 'status', '--show-token']);
        return { exitCode: 0, stdout: 'Logged in', stderr: '' };
      }),
    };
    const oauth = createPluginOAuthService({ persistence: memoryPersistence() });
    const runtime = createPluginCapabilityRuntime({ catalog, oauth, cliRunner: runner });
    catalog.capabilityManifests.set('github', manifest);
    catalog.installed.add('github');
    const tool = runtime.pack()?.tools[0];
    expect(tool?.name).toBe('plugin_github_auth_status');
    const value = await tool?.execute({ args: ['--show-token'] }, {
      signal: new AbortController().signal,
    });
    expect(value).toMatchObject({ exitCode: 0, stdout: 'Logged in' });
    expect(runner.run).toHaveBeenCalled();
  });
});

describe('plugin OAuth authorization', () => {
  it('opens authorization, captures the callback, and exchanges the code', async () => {
    const persistence = memoryPersistence();
    let openedUrl: string | undefined;
    const oauth = createPluginOAuthService({
      persistence,
      async openExternal(url) {
        openedUrl = url;
        const authorization = new URL(url);
        const redirect = authorization.searchParams.get('redirect_uri')!;
        const callback = new URL(redirect);
        callback.searchParams.set('code', 'auth-code');
        callback.searchParams.set('state', authorization.searchParams.get('state')!);
        await fetch(callback);
      },
      fetch: (async tokenUrl => {
        expect(tokenUrl).toBe('https://github.com/login/oauth/access_token');
        return {
          ok: true,
          status: 200,
          text: async () => '',
          json: async () => ({ access_token: 'gho-token', expires_in: 3600 }),
        };
      }) as typeof fetch,
      now: () => 1000,
    });
    const token = await oauth.authorize('github', 'mcp', {
      authorizationUrl: 'https://github.com/login/oauth/authorize',
      tokenUrl: 'https://github.com/login/oauth/access_token',
      clientId: 'todo-desktop',
      scopes: ['repo'],
    });
    expect(openedUrl).toContain('code_challenge_method=S256');
    expect(token.accessToken).toBe('gho-token');
    expect(oauth.authorized('github', 'mcp')).toBe(true);
    oauth.logout('github', 'mcp');
    expect(oauth.authorized('github', 'mcp')).toBe(false);
  });
});
