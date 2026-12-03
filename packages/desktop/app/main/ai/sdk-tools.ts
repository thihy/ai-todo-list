import {
  createReadToolDefinition, createWriteToolDefinition, createEditToolDefinition,
  createLsToolDefinition,
  createPowerShellToolDefinition,
  type ToolDefinition,
  type PowerShellOperations,
} from '@earendil-works/pi-coding-agent';
import { createSdkSearchTools } from './sdk-search';

export interface SdkToolsOptions {
  powershell?: PowerShellOperations;
}

/** Use Pi's maintained implementations; the host supplies policy and UI. */
// Pi's heterogeneous tool registry uses erased schema/detail generics.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createSdkTools(workspace: string, options?: SdkToolsOptions): ToolDefinition<any, any>[] {
  return [
    createReadToolDefinition(workspace),
    createWriteToolDefinition(workspace),
    createEditToolDefinition(workspace),
    ...createSdkSearchTools(workspace),
    createLsToolDefinition(workspace),
    ...(process.platform === 'win32'
      ? [createPowerShellToolDefinition(workspace, { operations: options?.powershell })]
      // No uncontained command backend on platforms without network isolation.
      : []),
  ];
}
