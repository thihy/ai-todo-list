// Compatibility logger facade. The Cordis application runtime owns the actual
// privacy-safe logging service; early pre-runtime logs use a lazily-created
// console/file fallback with the same redaction pipeline.

import { app } from 'electron';
import { join } from 'node:path';
import {
  PrivacySafeLoggingService,
  redactSensitiveText,
} from '@ai-todo/platform';
import type { AppLoggingService, AppLogLevel } from '@ai-todo/contracts';

let activeService: AppLoggingService | null = null;
let fallbackService: AppLoggingService | null = null;
let threshold: AppLogLevel = 'info';

export function logDir(): string | null {
  if (activeService) return activeService.logDirectory;
  try {
    return app.getPath('userData');
  } catch {
    return null;
  }
}

export function logPath(): string | null {
  if (activeService) return activeService.logFilePath;
  const dir = logDir();
  return dir === null ? null : join(dir, 'todo-list.log');
}

function fallback(): AppLoggingService {
  if (!fallbackService) {
    fallbackService = new PrivacySafeLoggingService({
      logDirectory: logDir(),
      logFileName: 'todo-list.log',
    });
    fallbackService.setThreshold(threshold);
  }
  return fallbackService;
}

export function bindLoggingService(service: AppLoggingService): void {
  activeService = service;
  service.setThreshold(threshold);
}

export function unbindLoggingService(service: AppLoggingService): void {
  if (activeService === service) activeService = null;
}

export const logger = {
  setThreshold(level: AppLogLevel): void {
    threshold = level;
    activeService?.setThreshold(level);
    fallbackService?.setThreshold(level);
  },
  debug(message: string): void {
    (activeService ?? fallback()).debug(message);
  },
  info(message: string): void {
    (activeService ?? fallback()).info(message);
  },
  warn(message: string): void {
    (activeService ?? fallback()).warn(message);
  },
  error(message: string): void {
    (activeService ?? fallback()).error(message);
  },
};

export { redactSensitiveText };
