export type ShellExecutionMode = 'sandbox' | 'direct';
export type SandboxNetworkMode = 'offline' | 'outbound';

export interface SandboxDiagnostic {
  mode: ShellExecutionMode;
  workspace: string;
  paths: { path: string; access: 'workspace' | 'read' | 'write'; issue?: string }[];
  launched: boolean;
  isolationTier?: string;
  error?: string;
}

export function validateShellExecutionMode(value: unknown): ShellExecutionMode {
  if (value !== 'sandbox' && value !== 'direct') throw new Error('PowerShell 执行方式无效');
  return value;
}
