import {
  createReadToolDefinition, createWriteToolDefinition, createEditToolDefinition,
  createFindToolDefinition, createGrepToolDefinition, createLsToolDefinition,
  createPowerShellToolDefinition,
  type ToolDefinition,
  type PowerShellOperations,
} from '@earendil-works/pi-coding-agent';

/** Use Pi's maintained implementations; the host supplies policy and UI. */
// Pi's heterogeneous tool registry uses erased schema/detail generics.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createSdkTools(workspace: string, options?: { powershell?: PowerShellOperations }): ToolDefinition<any, any>[] {
  return [
    createReadToolDefinition(workspace),
    createWriteToolDefinition(workspace),
    createEditToolDefinition(workspace),
    createFindToolDefinition(workspace),
    createGrepToolDefinition(workspace),
    createLsToolDefinition(workspace),
    ...(process.platform === 'win32'
      ? [createPowerShellToolDefinition(workspace, { operations: options?.powershell })]
      // No uncontained command backend on platforms without network isolation.
      : []),
  ];
}
