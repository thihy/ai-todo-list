import type { ToolResultView, ReadFileLine, FileDiff } from './tool-types';

export function readResultToView(_args: unknown, result: unknown): ToolResultView {
  const path = stringField(result, 'file_path')
    ?? stringField(result, 'path')
    ?? stringField(_args, 'file_path')
    ?? stringField(_args, 'path')
    ?? 'unknown';
  const output = stringField(result, 'output');
  const explicitLines = arrayField(result, 'lines') as ReadFileLine[] | undefined;
  const lines: ReadFileLine[] = explicitLines && explicitLines.length > 0
    ? explicitLines
    : output !== undefined
      ? parseNumberedLines(output)
      : [];
  return {
    card: 'read',
    title: '读取',
    path,
    offset: 1,
    lines,
    totalLines: lines.length,
  };
}

function parseNumberedLines(output: string): ReadFileLine[] {
  const lines: ReadFileLine[] = [];
  for (const raw of output.split(/\r?\n/)) {
    if (raw === '') continue;
    const idx = raw.indexOf('│');
    if (idx === -1) {
      lines.push({ number: lines.length + 1, text: raw });
      continue;
    }
    const numStr = raw.slice(0, idx).trim();
    const text = raw.slice(idx + 1);
    const n = Number.parseInt(numStr, 10);
    lines.push(Number.isFinite(n) ? { number: n, text } : { number: lines.length + 1, text });
  }
  return lines;
}

export function writeEditToView(toolName: 'write' | 'edit', args: unknown, result: unknown): ToolResultView {
  const filePath = stringField(args, 'file_path')
    ?? stringField(result, 'file_path')
    ?? stringField(result, 'path')
    ?? 'unknown';
  const newText = toolName === 'write'
    ? stringField(args, 'content') ?? ''
    : stringField(result, 'newText') ?? stringField(args, 'new_string') ?? stringField(args, 'new_text') ?? '';

  const oldText = stringField(result, 'oldText')
    ?? (toolName === 'edit' ? stringField(args, 'old_string') ?? stringField(args, 'old_text') ?? null : null);
  const diff: FileDiff = { path: filePath, oldText, newText };
  return {
    card: 'diff',
    title: `${toolName === 'write' ? '写入' : '编辑'} ${filePath}`,
    diffs: [diff],
  };
}

export function grepResultToView(args: unknown, result: unknown): ToolResultView {
  const pattern = stringField(args, 'pattern') ?? '';
  const path = stringField(args, 'path') ?? '';
  const output = stringField(result, 'output') ?? '';
  const lines = output === '' ? [] : output.split(/\r?\n/).filter((l) => l.length > 0);
  // Group matches by their file (first colon-separated field). Files keep
  // first-seen order via insertion into the map.
  const groups = new Map<string, { lineNumber: number; line: string }[]>();
  for (const raw of lines) {
    const match = /^(.*?):(\d+):(.*)$/.exec(raw);
    let file: string;
    let lineNum: number;
    let text: string;
    if (!match) {
      file = path || '(unknown)';
      lineNum = 1;
      text = raw;
    } else {
      file = match[1];
      lineNum = Number(match[2]);
      text = match[3];
    }
    const arr = groups.get(file) ?? [];
    arr.push({ lineNumber: lineNum, line: text });
    groups.set(file, arr);
  }
  const files = Array.from(groups.entries()).map(([filePath, matches]) => ({
    path: filePath,
    matches,
  }));
  const totalCount = files.reduce((n, f) => n + f.matches.length, 0);
  return {
    card: 'search',
    shape: 'matches',
    title: `grep · ${pattern}`,
    files,
    truncated: false,
    total: totalCount,
  };
}

export function globResultToView(args: unknown, result: unknown): ToolResultView {
  const pattern = stringField(args, 'pattern') ?? '';
  // Two shapes observed: array of strings, or { files: string[] }.
  const paths: string[] = Array.isArray(result)
    ? result.filter((s): s is string => typeof s === 'string')
    : (arrayField(result, 'files') as string[] | undefined)?.filter((s): s is string => typeof s === 'string')
      ?? (arrayField(result, 'paths') as string[] | undefined)?.filter((s): s is string => typeof s === 'string')
        ?? [];
  return {
    card: 'search',
    shape: 'paths',
    title: `glob · ${pattern}`,
    paths,
    truncated: false,
    total: paths.length,
  };
}

export function bashToView(toolName: 'bash' | 'pwsh', args: unknown, result: unknown): ToolResultView {
  const command = stringField(args, 'command') ?? stringField(args, 'script') ?? '';
  if (typeof result === 'string') {
    const signal = /\n\[killed by signal: ([^\]\n]+)\]$/.exec(result);
    const exit = /\n\[exit code: (\d+)\]$/.exec(result);
    const marker = signal ?? exit;
    return {
      card: 'terminal', title: `${toolName} · ${truncate(command, 60)}`,
      output: marker ? result.slice(0, marker.index) : result,
      ...(signal ? { signal: signal[1] } : { exitCode: exit ? Number(exit[1]) : 0 }),
    };
  }
  const envelope = result as { stdout?: unknown; stderr?: unknown; timedOut?: boolean; timeoutMs?: number } | null;
  const stdout = stringField(result, 'output')
    ?? stringField(result, 'stdout')
    ?? stringField(envelope?.stdout, 'text')
    ?? '';
  const stderr = stringField(result, 'stderr') ?? stringField(envelope?.stderr, 'text') ?? '';
  const output = stdout + (stderr ? `\n[stderr]\n${stderr}` : '')
    + (envelope?.timedOut ? `\n[timed out after ${envelope.timeoutMs}ms]` : '');
  const exitCode = numberField(result, 'exitCode');
  const signal = stringField(result, 'signal');
  return {
    card: 'terminal',
    title: `${toolName === 'bash' ? 'bash' : 'pwsh'} · ${truncate(command, 60)}`,
    ...(output !== '' ? { output } : {}),
    ...(typeof exitCode === 'number' ? { exitCode } : {}),
    ...(signal ? { signal } : {}),
  };
}

// ─── tiny data-shape helpers ───────────────────────────────────────────────

function stringField(v: unknown, key: string): string | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const x = (v as Record<string, unknown>)[key];
  return typeof x === 'string' ? x : undefined;
}

function numberField(v: unknown, key: string): number | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const x = (v as Record<string, unknown>)[key];
  return typeof x === 'number' && Number.isFinite(x) ? x : undefined;
}

function arrayField(v: unknown, key: string): unknown[] | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const x = (v as Record<string, unknown>)[key];
  return Array.isArray(x) ? x : undefined;
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, max - 1) + '…';
}
