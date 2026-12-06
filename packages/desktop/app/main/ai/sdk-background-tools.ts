import { Type } from '@earendil-works/pi-ai';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import type { BackgroundJobRegistry } from './background-jobs';

// SDK registries contain heterogeneous tool schemas and result details.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type NativeTool = ToolDefinition<any, any>;

export function withBackgroundShell(tool: NativeTool, jobs: BackgroundJobRegistry, owner: string, invocation?: () => string | undefined): NativeTool {
  return {
    ...tool,
    description: `${tool.description}\nSet run_in_background=true to return a tracked job immediately. Read it with job_output, list it with job_list and stop it with job_kill. timeout is in seconds; timeoutMs is the compatibility form in milliseconds.`,
    parameters: Type.Object({
      ...tool.parameters.properties,
      run_in_background: Type.Optional(Type.Boolean()),
      timeoutMs: Type.Optional(Type.Number({ minimum: 1 })),
    }),
    execute: async (callId, args, signal, update, context) => {
      signal?.throwIfAborted();
      const { run_in_background: background, timeoutMs, ...input } = args as { command: string; timeout?: number; timeoutMs?: number; run_in_background?: boolean };
      if (input.timeout === undefined && timeoutMs !== undefined) input.timeout = timeoutMs / 1000;
      if (!background) return tool.execute(callId, input, signal, update, context);
      const job = jobs.start(owner, tool.name === 'powershell' ? 'pwsh' : tool.name,
        (jobSignal, onUpdate) => tool.execute(callId, input, jobSignal, onUpdate, context), invocation?.());
      const receipt = { kind: 'background', jobId: job.id, status: job.status };
      return { content: [{ type: 'text', text: JSON.stringify(receipt) }], details: receipt };
    },
  };
}

export function createBackgroundTools(jobs: BackgroundJobRegistry, owner: string): ToolDefinition[] {
  return [
    { name: 'job_list', label: '后台任务', description: 'List actual background jobs owned by this conversation. Never invent a job id.', parameters: Type.Object({}),
      execute: async () => {
        const result = jobs.list(owner);
        return { content: [{ type: 'text', text: JSON.stringify(result) }], details: result };
      } },
    { name: 'job_output', label: '读取后台输出', description: 'Read new output from an owned background job. wait=true waits up to 5 seconds for settlement. The status is authoritative; running/stopping is not completion.',
      parameters: Type.Object({ job_id: Type.String(), wait: Type.Optional(Type.Boolean()) }),
      execute: async (_callId, args, signal) => {
        const input = args as { job_id: string; wait?: boolean };
        if (input.wait) await jobs.wait(input.job_id, owner, 5000, signal);
        signal?.throwIfAborted();
        const result = jobs.read(input.job_id, owner);
        const text = `${result.truncated ? '[Earlier output truncated]\n' : ''}${result.output}${result.error ? `\n${result.error}` : ''}\n[status: ${result.status}]`;
        return { content: [{ type: 'text', text }], details: result };
      } },
    { name: 'job_kill', label: '停止后台任务', description: 'Stop an owned background job and wait for real process settlement. A stopping response means cleanup is still in progress.',
      parameters: Type.Object({ job_id: Type.String() }),
      execute: async (_callId, args, signal) => {
        const input = args as { job_id: string };
        jobs.kill(input.job_id, owner);
        const result = await jobs.wait(input.job_id, owner, 5000, signal);
        return { content: [{ type: 'text', text: JSON.stringify(result) }], details: result };
      } },
  ];
}
