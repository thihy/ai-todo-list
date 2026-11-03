export type ShellExecutionMode = 'sandbox' | 'direct';

export function validateShellExecutionMode(value: unknown): ShellExecutionMode {
  if (value !== 'sandbox' && value !== 'direct') throw new Error('PowerShell 执行方式无效');
  return value;
}
