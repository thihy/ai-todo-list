const MAX_DIAGNOSTIC_LENGTH = 500;

export interface RedactedPluginError {
  readonly name: string;
  readonly code?: string;
  readonly message: string;
}

function redactSecrets(message: string): string {
  return message
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[redacted-key]')
    .replace(/\b(api[_-]?key|token|secret|password)\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]');
}

function redactPaths(message: string): string {
  return message
    .replace(/file:\/\/\/[^\s"'<>]+/gi, '[path]')
    .replace(/\b[A-Za-z]:\\(?:[^\\\s"'<>]+\\)*[^\\\s"'<>]*/g, '[path]')
    .replace(/(^|[\s("'=])\/(?:[^/\s"'<>]+\/)+[^/\s"'<>]*/g, '$1[path]');
}

export function redactPluginError(error: unknown): RedactedPluginError {
  const value = error instanceof Error ? error : new Error(String(error));
  const code = (error as { code?: unknown } | null)?.code;
  return {
    name: value.name || 'Error',
    ...(typeof code === 'string' ? { code } : {}),
    message: redactPaths(redactSecrets(value.message))
      .slice(0, MAX_DIAGNOSTIC_LENGTH),
  };
}
