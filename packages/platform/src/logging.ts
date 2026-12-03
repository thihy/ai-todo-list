import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  APP_SERVICE_KEYS,
  type AppLogLevel,
  type AppLoggingService,
} from '@ai-todo/contracts';
import type { Plugin } from '@ai-todo/kernel';

const LEVELS: Record<AppLogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const MAX_LOG_MESSAGE_LENGTH = 4_000;

let stdoutPipeGuardInstalled = false;

function defaultConsoleSink(line: string): void {
  const stdout = process.stdout;
  if (stdout && typeof stdout.on === 'function' && !stdoutPipeGuardInstalled) {
    stdout.on('error', (error: NodeJS.ErrnoException) => {
      // Detached terminals and redirected launchers can close stdout while the
      // Electron process is still logging. The file sink remains authoritative.
      if (error.code === 'EPIPE') return;
      throw error;
    });
    stdoutPipeGuardInstalled = true;
  }
  try {
    console.log(line);
  } catch {
    // Logging must never take down the application.
  }
}

/**
 * Redact user-identifying paths, credentials, email addresses and opaque
 * blobs before a line reaches either the console or the persistent log.
 */
export function redactSensitiveText(raw: string): string {
  if (typeof raw !== 'string' || raw.length === 0) return '未知错误';
  let value = raw.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
  value = value
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[redacted-key]')
    .replace(
      /\b(api[_-]?key|token|secret|password)\s*[:=]\s*[^\s,;'"]+/gi,
      '$1=[redacted]',
    )
    .replace(/file:\/\/\/[^\s"'<>]+/gi, '<path>')
    .replace(/\b[A-Za-z]:\\(?:[^\\\s"'<>]+\\)*[^\\\s"'<>]*/g, '<path>')
    .replace(/(^|[\s("'=])\/(?:[^/\s"'<>]+\/)+[^/\s"'<>]*/g, '$1<path>')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<email>')
    .replace(/\b[A-Za-z0-9+/=_-]{40,}\b/g, '<blob>');
  if (value.length > MAX_LOG_MESSAGE_LENGTH) {
    value = `${value.slice(0, MAX_LOG_MESSAGE_LENGTH)}...`;
  }
  return value;
}

export interface PrivacySafeLoggingOptions {
  readonly logDirectory: string | null;
  readonly logFileName: string;
  readonly now?: () => Date;
  readonly consoleSink?: (line: string) => void;
}

export class PrivacySafeLoggingService implements AppLoggingService {
  readonly logDirectory: string | null;
  readonly logFilePath: string | null;
  private threshold: AppLogLevel = 'info';
  private readonly now: () => Date;
  private readonly consoleSink: (line: string) => void;

  constructor(options: PrivacySafeLoggingOptions) {
    this.logDirectory = options.logDirectory;
    this.logFilePath = options.logDirectory === null
      ? null
      : join(options.logDirectory, options.logFileName);
    this.now = options.now ?? (() => new Date());
    this.consoleSink = options.consoleSink ?? defaultConsoleSink;
  }

  setThreshold(level: AppLogLevel): void {
    this.threshold = level;
  }

  debug(message: string): void {
    this.write('debug', message);
  }

  info(message: string): void {
    this.write('info', message);
  }

  warn(message: string): void {
    this.write('warn', message);
  }

  error(message: string): void {
    this.write('error', message);
  }

  private write(level: AppLogLevel, message: string): void {
    if (LEVELS[level] < LEVELS[this.threshold]) return;
    const line = `${this.now().toISOString()} [${level.toUpperCase()}] ${redactSensitiveText(message)}`;
    try {
      this.consoleSink(line);
    } catch {
      // Logging must never take down the application.
    }
    if (!this.logFilePath) return;
    try {
      mkdirSync(dirname(this.logFilePath), { recursive: true });
      appendFileSync(this.logFilePath, `${line}\n`);
    } catch {
      // Logging must never take down the application.
    }
  }
}

export interface LoggingPluginOptions {
  readonly logFileName?: string;
  readonly convertConsole?: (line: string) => void;
}

export function createLoggingPlugin(
  options: LoggingPluginOptions = {},
): Plugin<unknown> {
  return {
    name: 'platform-logging',
    apply(ctx) {
      const paths = ctx.get(APP_SERVICE_KEYS.paths);
      if (!paths) throw new Error('app.paths is unavailable');
      ctx.provide(
        APP_SERVICE_KEYS.logging,
        new PrivacySafeLoggingService({
          logDirectory: paths.logDirectory,
          logFileName: options.logFileName ?? 'todo-list.log',
          ...(options.convertConsole ? { consoleSink: options.convertConsole } : {}),
        }),
      );
    },
  };
}
