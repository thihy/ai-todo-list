import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DataPathsService,
  PrivacySafeLoggingService,
  StartupStateService,
  redactSensitiveText,
} from '../../src/index.js';

const temporaryDirectories: string[] = [];

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'cordis-platform-'));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

describe('Cordis platform services', () => {
  it('resolves development, production, and custom data paths', () => {
    const userDataDir = join('C:\\Users\\Alice\\AppData\\Roaming', 'AI Todo-dev');
    const options = {
      userDataDir,
      rootDirectoryName: '.todo-list',
      developmentRootDirectoryName: '.todo-list-dev',
      configFileName: 'config.json',
      configDirectoryName: 'config',
      logFileName: 'todo-list.log',
      aiWorkspaceDirectoryName: 'ai-workspace',
      todosDirectoryName: 'todos',
    };
    const development = new DataPathsService({ ...options, isPackaged: false });
    const production = new DataPathsService({ ...options, isPackaged: true });

    expect(development.defaultDataDir).toMatch(/AppData[\\/]Roaming[\\/]\.todo-list-dev$/);
    expect(production.defaultDataDir).toMatch(/AppData[\\/]Roaming[\\/]\.todo-list$/);
    expect(development.snapshot(null, null)).toMatchObject({
      userDataDir,
      configPath: join(development.defaultDataDir, 'config', 'config.json'),
      logFilePath: join(userDataDir, 'todo-list.log'),
      todosDir: join(development.defaultDataDir, 'todos'),
      aiWorkspaceDir: join(development.defaultDataDir, 'ai-workspace'),
    });

    const custom = join(userDataDir, 'custom-data');
    expect(development.snapshot(custom, join(custom, 'custom-ai'))).toMatchObject({
      dataDir: custom,
      configPath: join(custom, 'config', 'config.json'),
      todosDir: join(custom, 'todos'),
      aiWorkspaceDir: join(custom, 'custom-ai'),
    });
  });

  it('redacts secrets, paths, emails, and opaque blobs before writing', () => {
    const directory = temporaryDirectory();
    const lines: string[] = [];
    const logging = new PrivacySafeLoggingService({
      logDirectory: directory,
      logFileName: 'todo-list.log',
      consoleSink: line => lines.push(line),
      now: () => new Date('2026-11-28T00:00:00.000Z'),
    });

    logging.info(
      'path=C:\\Users\\Alice\\private.txt apiKey=sk-secret-value ' +
      'token=abcdefghijklmnopqrstuvwxyz0123456789 user@example.com',
    );
    logging.debug('hidden at debug threshold');
    logging.setThreshold('debug');
    logging.debug('visible at debug threshold');

    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('[INFO]');
    expect(lines[0]).not.toContain('Alice');
    expect(lines[0]).not.toContain('sk-secret-value');
    expect(lines[0]).not.toContain('user@example.com');
    expect(lines[1]).toContain('visible at debug threshold');
    expect(readFileSync(join(directory, 'todo-list.log'), 'utf8')).not.toContain('Alice');
    expect(redactSensitiveText('/home/alice/private.txt Bearer abc.def')).toEqual(
      '<path> Bearer [redacted]',
    );
  });

  it('owns current startup snapshots and releases subscriptions', () => {
    let now = 1_000;
    const emitted: string[] = [];
    const startup = new StartupStateService({
      processStartedAt: now,
      now: () => now,
      onSnapshot: snapshot => emitted.push(snapshot.core.phase),
    });
    const snapshots: string[] = [];
    const unsubscribe = startup.subscribe(snapshot => {
      snapshots.push(`${snapshot.core.phase}:${snapshot.ai.status}`);
    });

    startup.setCorePhase('settings');
    now = 1_250;
    startup.markCoreReady();
    now = 1_500;
    startup.markAiFailed('failed at C:\\Users\\Alice\\secret apiKey=hidden-value');

    expect(startup.snapshot()).toMatchObject({
      core: { status: 'ready', phase: 'core-ready' },
      ai: {
        status: 'failed',
        phase: 'ai-failed',
        errorMessage: 'failed at <path> apiKey=[redacted]',
      },
      elapsedMs: 500,
    });
    expect(startup.tryStartAiRetry()).toBe(true);
    expect(startup.tryStartAiRetry()).toBe(false);
    expect(startup.snapshot().ai.status).toBe('loading');
    startup.finishAiRetry();
    expect(snapshots).toContain('settings:pending');
    expect(snapshots).toContain('core-ready:failed');
    expect(emitted).toContain('core-ready');

    unsubscribe();
    startup.dispose();
    startup.setCorePhase('file-stores');
    expect(snapshots).toHaveLength(4);
  });

  it('writes only the current log file when the directory exists', () => {
    const directory = temporaryDirectory();
    const logging = new PrivacySafeLoggingService({
      logDirectory: directory,
      logFileName: 'todo-list.log',
      consoleSink: () => undefined,
    });
    logging.info('persisted');
    expect(existsSync(join(directory, 'todo-list.log'))).toBe(true);
    expect(readFileSync(join(directory, 'todo-list.log'), 'utf8')).toContain('persisted');
  });

  it('keeps persisting logs when the console sink fails', () => {
    const directory = temporaryDirectory();
    const logging = new PrivacySafeLoggingService({
      logDirectory: directory,
      logFileName: 'todo-list.log',
      consoleSink: () => { throw new Error('EPIPE: broken pipe, write'); },
    });

    logging.info('persisted after console failure');
    expect(readFileSync(join(directory, 'todo-list.log'), 'utf8')).toContain('persisted after console failure');
  });

  it('keeps file logging alive when the default console sink throws', () => {
    const directory = temporaryDirectory();
    const logging = new PrivacySafeLoggingService({
      logDirectory: directory,
      logFileName: 'todo-list.log',
    });
    vi.spyOn(console, 'log').mockImplementation(() => {
      throw new Error('EPIPE: broken pipe, write');
    });

    expect(() => logging.info('persisted')).not.toThrow();
    expect(readFileSync(join(directory, 'todo-list.log'), 'utf8')).toContain('persisted');
  });
});
