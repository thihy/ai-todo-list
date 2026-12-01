import { spawn } from 'node:child_process';
import type {
  AICapabilityPack,
  AIPermissionTier,
  AIMcpServerContribution,
  AIToolContribution,
  PluginCapability,
  PluginCapabilityManifest,
  PluginCapabilityRuntimeService,
  PluginCapabilityStatus,
  PluginCliCapability,
  PluginCliToolCapability,
  PluginMcpCapability,
  PluginCapabilityPermissionTier,
  PluginOAuth2Capability,
} from '@ai-todo/contracts';
import type { PluginOAuthService } from './oauth';

export const PLUGIN_AI_CAPABILITY_KEY = 'aiCapabilities';

export interface PluginCapabilityCatalog {
  /** All known plugin ids, whether or not the user has installed them. */
  snapshot(): Readonly<Record<string, boolean>>;
  capabilities(id: string): Readonly<Record<string, unknown>> | null;
  available(id: string): boolean;
  subscribe(listener: () => void): () => void;
}

export interface PluginCliExecution {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface PluginCliRunner {
  run(command: readonly string[], options: {
    timeoutMs: number;
    signal: AbortSignal;
    stdin?: string;
  }): Promise<PluginCliExecution>;
}

export interface PluginCapabilityRuntimeOptions {
  catalog: PluginCapabilityCatalog;
  oauth: PluginOAuthService;
  cliRunner?: PluginCliRunner;
  onError?: (error: unknown, pluginId: string) => void;
}

export interface PluginCapabilityRuntime extends PluginCapabilityRuntimeService {
  pack(): AICapabilityPack | undefined;
  subscribe(listener: () => void): () => void;
  dispose(): Promise<void>;
}

const CAPABILITY_ID = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/;
const CLI_TOOL_ID = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
const MAX_STDIO_BYTES = 1024 * 1024;

const PERMISSION_TIERS: ReadonlySet<PluginCapabilityPermissionTier> = new Set([
  'auto',
  'notify-undo',
  'block',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function permissionTier(value: unknown): PluginCapabilityPermissionTier | undefined {
  return typeof value === 'string' && PERMISSION_TIERS.has(value as PluginCapabilityPermissionTier)
    ? value as PluginCapabilityPermissionTier
    : undefined;
}

function parseOAuth2(raw: unknown): PluginOAuth2Capability | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!isRecord(raw)) throw new Error('oauth2 must be an object');
  const scopes = raw.scopes;
  if (!Array.isArray(scopes) || scopes.some(scope => typeof scope !== 'string')) {
    throw new Error('oauth2.scopes must be string[]');
  }
  for (const field of ['authorizationUrl', 'tokenUrl', 'clientId'] as const) {
    if (typeof raw[field] !== 'string' || !raw[field]) {
      throw new Error(`oauth2.${field} must be a non-empty string`);
    }
  }
  return {
    authorizationUrl: raw.authorizationUrl as string,
    tokenUrl: raw.tokenUrl as string,
    clientId: raw.clientId as string,
    scopes: scopes as string[],
    ...(typeof raw.clientSecret === 'string' && raw.clientSecret
      ? { clientSecret: raw.clientSecret }
      : {}),
  };
}

function parseMcp(raw: unknown): PluginMcpCapability {
  if (!isRecord(raw)) throw new Error('MCP capability must be an object');
  for (const field of ['id', 'name', 'version', 'url'] as const) {
    if (typeof raw[field] !== 'string' || !raw[field]) {
      throw new Error(`MCP capability ${field} must be a non-empty string`);
    }
  }
  const id = raw.id as string;
  if (!CAPABILITY_ID.test(id)) throw new Error(`Invalid MCP capability id: ${id}`);
  const url = new URL(raw.url as string);
  if (url.protocol !== 'https:' && !(
    url.protocol === 'http:' &&
    (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
  )) {
    throw new Error(`MCP capability url must use HTTP(S): ${id}`);
  }
  if (raw.toolPrefix !== undefined && (typeof raw.toolPrefix !== 'string' || !raw.toolPrefix)) {
    throw new Error(`MCP capability toolPrefix must be a non-empty string: ${id}`);
  }
  if (
    raw.timeoutMs !== undefined &&
    (typeof raw.timeoutMs !== 'number' || !Number.isFinite(raw.timeoutMs) || raw.timeoutMs <= 0)
  ) {
    throw new Error(`MCP capability timeoutMs must be positive: ${id}`);
  }
  return {
    kind: 'mcp',
    id,
    name: raw.name as string,
    version: raw.version as string,
    url: url.href,
    ...(typeof raw.toolPrefix === 'string' ? { toolPrefix: raw.toolPrefix } : {}),
    ...(typeof raw.timeoutMs === 'number' ? { timeoutMs: raw.timeoutMs } : {}),
    ...(permissionTier(raw.permissionTier) ? { permissionTier: permissionTier(raw.permissionTier)! } : {}),
    ...(parseOAuth2(raw.oauth2) ? { oauth2: parseOAuth2(raw.oauth2)! } : {}),
  };
}

function parseCliTool(raw: unknown): PluginCliToolCapability {
  if (!isRecord(raw)) throw new Error('CLI tool must be an object');
  for (const field of ['name', 'description'] as const) {
    if (typeof raw[field] !== 'string' || !raw[field]) {
      throw new Error(`CLI tool ${field} must be a non-empty string`);
    }
  }
  const name = raw.name as string;
  if (!CLI_TOOL_ID.test(name)) throw new Error(`Invalid CLI tool name: ${name}`);
  if (
    raw.timeoutMs !== undefined &&
    (typeof raw.timeoutMs !== 'number' || !Number.isFinite(raw.timeoutMs) || raw.timeoutMs <= 0)
  ) {
    throw new Error(`CLI tool timeoutMs must be positive: ${name}`);
  }
  return {
    name,
    description: raw.description as string,
    ...(Array.isArray(raw.command) && raw.command.length > 0 &&
      raw.command.every(part => typeof part === 'string' && part)
      ? { command: raw.command as string[] }
      : {}),
    ...(permissionTier(raw.permissionTier) ? { permissionTier: permissionTier(raw.permissionTier)! } : {}),
    ...(typeof raw.timeoutMs === 'number' ? { timeoutMs: raw.timeoutMs } : {}),
    ...(raw.stdin === true ? { stdin: true } : {}),
  };
}

function parseCli(raw: unknown): PluginCliCapability {
  if (!isRecord(raw)) throw new Error('CLI capability must be an object');
  for (const field of ['id', 'name', 'description'] as const) {
    if (typeof raw[field] !== 'string' || !raw[field]) {
      throw new Error(`CLI capability ${field} must be a non-empty string`);
    }
  }
  const id = raw.id as string;
  if (!CAPABILITY_ID.test(id)) throw new Error(`Invalid CLI capability id: ${id}`);
  if (!Array.isArray(raw.command) || raw.command.length === 0 || raw.command.some(part => typeof part !== 'string' || !part)) {
    throw new Error(`CLI capability command must be a non-empty string[]: ${id}`);
  }
  if (!Array.isArray(raw.tools) || raw.tools.length === 0) {
    throw new Error(`CLI capability must declare tools: ${id}`);
  }
  return {
    kind: 'cli',
    id,
    name: raw.name as string,
    description: raw.description as string,
    command: raw.command as string[],
    tools: raw.tools.map(parseCliTool),
  };
}

export function parsePluginCapabilityManifest(raw: unknown): PluginCapabilityManifest {
  if (!isRecord(raw)) throw new Error('plugin AI capabilities must be an object');
  const mcpServers = raw.mcpServers;
  const cli = raw.cli;
  if (mcpServers !== undefined && !Array.isArray(mcpServers)) {
    throw new Error('mcpServers must be an array');
  }
  if (cli !== undefined && !Array.isArray(cli)) throw new Error('cli must be an array');
  return {
    ...(Array.isArray(mcpServers) ? { mcpServers: mcpServers.map(parseMcp) } : {}),
    ...(Array.isArray(cli) ? { cli: cli.map(parseCli) } : {}),
  };
}

export function pluginCapabilities(
  id: string,
  raw: Readonly<Record<string, unknown>> | null,
  onError?: (error: unknown, pluginId: string) => void,
): readonly PluginCapability[] {
  if (!raw || !raw[PLUGIN_AI_CAPABILITY_KEY]) return [];
  try {
    const manifest = parsePluginCapabilityManifest(raw[PLUGIN_AI_CAPABILITY_KEY]);
    return [...(manifest.mcpServers ?? []), ...(manifest.cli ?? [])];
  } catch (error) {
    onError?.(error, id);
    return [];
  }
}

function cliToolName(pluginId: string, toolName: string): string {
  return `plugin_${pluginId.replaceAll('-', '_')}_${toolName}`;
}

function createMcpContribution(
  pluginId: string,
  capability: PluginMcpCapability,
  oauth: PluginOAuthService,
): AIMcpServerContribution {
  const fallbackTier: AIPermissionTier = capability.permissionTier ?? 'block';
  return {
    id: `plugin-${pluginId}-${capability.id.replaceAll('_', '-')}`,
    name: capability.name,
    version: capability.version,
    ...(capability.toolPrefix ? { toolPrefix: capability.toolPrefix } : {}),
    ...(capability.timeoutMs ? { timeoutMs: capability.timeoutMs } : {}),
    permissionTier: () => fallbackTier,
    async start() {
      const token = capability.oauth2
        ? await oauth.token(pluginId, capability.id, capability.oauth2)
        : null;
      if (capability.oauth2 && !token) {
        throw new Error('未授权：请先完成该插件的 OAuth 授权');
      }
      return {
        url: capability.url,
        ...(token ? { token } : {}),
        async close() {},
      };
    },
  };
}

function cliParameters(tool: PluginCliToolCapability): unknown {
  return {
    type: 'object',
    properties: {
      args: {
        type: 'array',
        items: { type: 'string' },
        maxItems: 64,
        description: 'Arguments appended to the whitelisted command. Do not include the program name.',
      },
      ...(tool.stdin ? {
        stdin: { type: 'string', description: 'UTF-8 text passed to the process standard input.' },
      } : {}),
    },
    required: tool.stdin ? ['args', 'stdin'] : ['args'],
    additionalProperties: false,
  };
}

function createCliTool(
  pluginId: string,
  capability: PluginCliCapability,
  tool: PluginCliToolCapability,
  runner: PluginCliRunner,
): AIToolContribution {
  return {
    name: cliToolName(pluginId, tool.name),
    description: `${tool.description} 固定命令：${(tool.command ?? capability.command).join(' ')}。参数只允许追加 argv，不经过 shell。`,
    parameters: cliParameters(tool),
    permissionTier: tool.permissionTier ?? 'block',
    async execute(args, context) {
      if (!isRecord(args)) throw new Error('CLI tool arguments must be an object');
      const rawArgs = args.args;
      if (!Array.isArray(rawArgs) || rawArgs.some(value => typeof value !== 'string')) {
        throw new Error('args must be string[]');
      }
      if (rawArgs.length > 64) throw new Error('args may contain at most 64 values');
      const stdin = args.stdin;
      if (stdin !== undefined && typeof stdin !== 'string') throw new Error('stdin must be a string');
      if (!tool.stdin && stdin !== undefined) throw new Error(`${tool.name} does not accept stdin`);
      const execution = await runner.run([...(tool.command ?? capability.command), ...rawArgs], {
        timeoutMs: tool.timeoutMs ?? 60_000,
        signal: context.signal as AbortSignal,
        ...(typeof stdin === 'string' ? { stdin } : {}),
      });
      const value = {
        exitCode: execution.exitCode,
        stdout: execution.stdout,
        stderr: execution.stderr,
      };
      return value;
    },
    renderModelResult(value) {
      const result = value as PluginCliExecution;
      return [{
        type: 'text',
        text: `exitCode=${result.exitCode}\n${result.stdout}${result.stderr ? `\nstderr:\n${result.stderr}` : ''}`,
      }];
    },
  };
}

export function createPluginCliRunner(): PluginCliRunner {
  return {
    run(command, options) {
      return new Promise<PluginCliExecution>((resolve, reject) => {
        const child = spawn(command[0]!, command.slice(1), {
          windowsHide: true,
          stdio: [options.stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        let truncated = false;
        let settled = false;
        const finish = (execution: PluginCliExecution, error?: Error): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          options.signal.removeEventListener('abort', abort);
          if (error) reject(error);
          else resolve(execution);
        };
        const truncate = (input: string, chunk: string): string => {
          if (truncated) return input;
          const next = input + chunk;
          if (Buffer.byteLength(next, 'utf8') <= MAX_STDIO_BYTES) return next;
          truncated = true;
          return `${next.slice(0, MAX_STDIO_BYTES)}\n[output truncated]`;
        };
        const abort = (): void => {
          if (!child.pid) return;
          if (process.platform === 'win32') {
            spawn('taskkill', ['/F', '/T', '/PID', String(child.pid)], { windowsHide: true });
          } else {
            child.kill('SIGTERM');
          }
        };
        const timer = setTimeout(() => {
          abort();
          finish({ exitCode: -1, stdout, stderr }, new Error(`CLI command timed out after ${options.timeoutMs}ms`));
        }, options.timeoutMs);
        options.signal.addEventListener('abort', abort, { once: true });
        if (options.signal.aborted) {
          abort();
          finish({ exitCode: -1, stdout, stderr }, new Error('CLI command aborted'));
          return;
        }
        child.stdout?.setEncoding('utf8');
        child.stderr?.setEncoding('utf8');
        child.stdout?.on('data', (chunk: string) => { stdout = truncate(stdout, chunk); });
        child.stderr?.on('data', (chunk: string) => { stderr = truncate(stderr, chunk); });
        child.on('error', error => finish({ exitCode: -1, stdout, stderr }, error));
        child.on('close', code => finish({
          exitCode: code ?? -1,
          stdout: truncated ? `${stdout}\n[output truncated]` : stdout,
          stderr,
        }));
        if (child.stdin) {
          child.stdin.on('error', () => undefined);
          child.stdin.end(options.stdin ?? '');
        }
      });
    },
  };
}

function statusFor(
  pluginId: string,
  capability: PluginCapability,
  installed: boolean,
  oauth: PluginOAuthService,
): PluginCapabilityStatus {
  const authorized = capability.kind === 'cli' || oauth.authorized(pluginId, capability.id);
  return {
    pluginId,
    capabilityId: capability.id,
    kind: capability.kind,
    name: capability.name,
    installed,
    authorized,
    ...(capability.kind === 'mcp' && capability.oauth2
      ? { expiresAt: oauth.expiresAt(pluginId, capability.id) }
      : {}),
    ...(!authorized ? { message: '未授权：请先完成 OAuth 授权' } : {}),
  };
}

export function createPluginCapabilityRuntime(options: PluginCapabilityRuntimeOptions): PluginCapabilityRuntime {
  const { catalog, oauth, onError } = options;
  const runner = options.cliRunner ?? createPluginCliRunner();
  const listeners = new Set<() => void>();
  const emitChange = (): void => {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // A failed listener must not block the next plugin capability refresh.
      }
    }
  };
  const unsubscribeCatalog = catalog.subscribe(emitChange);
  const unsubscribeOAuth = oauth.subscribe(emitChange);

  const allCapabilities = (): Array<{ pluginId: string; capability: PluginCapability }> => (
    Object.keys(catalog.snapshot()).flatMap(pluginId => (
      pluginCapabilities(pluginId, catalog.capabilities(pluginId), onError).map(capability => ({
        pluginId,
        capability,
      }))
    ))
  );

  return {
    statuses(pluginId?: string) {
      return allCapabilities()
        .filter(item => !pluginId || item.pluginId === pluginId)
        .map(item => statusFor(item.pluginId, item.capability, catalog.available(item.pluginId), oauth));
    },
    async authorize(pluginId, capabilityId) {
      const item = allCapabilities().find(candidate => (
        candidate.pluginId === pluginId && candidate.capability.id === capabilityId
      ));
      if (!item || item.capability.kind !== 'mcp' || !item.capability.oauth2) {
        throw new Error('该插件能力不支持 OAuth 授权');
      }
      await oauth.authorize(pluginId, capabilityId, item.capability.oauth2);
      return statusFor(pluginId, item.capability, catalog.available(pluginId), oauth);
    },
    logout(pluginId, capabilityId) {
      const item = allCapabilities().find(candidate => (
        candidate.pluginId === pluginId && candidate.capability.id === capabilityId
      ));
      if (!item) throw new Error('插件能力不存在');
      oauth.logout(pluginId, capabilityId);
      return statusFor(pluginId, item.capability, catalog.available(pluginId), oauth);
    },
    pack() {
      const mcpServers: AIMcpServerContribution[] = [];
      const tools: AIToolContribution[] = [];
      for (const { pluginId, capability } of allCapabilities()) {
        if (!catalog.available(pluginId)) continue;
        if (capability.kind === 'mcp') {
          mcpServers.push(createMcpContribution(pluginId, capability, oauth));
        } else {
          for (const tool of capability.tools) {
            tools.push(createCliTool(pluginId, capability, tool, runner));
          }
        }
      }
      if (!mcpServers.length && !tools.length) return undefined;
      return {
        tools,
        mcpServers,
      };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async dispose() {
      unsubscribeCatalog();
      unsubscribeOAuth();
      const current = [...listeners];
      listeners.clear();
      for (const listener of current) listener();
    },
  };
}
