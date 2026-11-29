import { describe, expect, it, vi } from 'vitest';
import { BackgroundJobRegistry, type JobResult } from '../../packages/desktop/app/main/ai/background-jobs';
import { withBackgroundShell, createBackgroundTools } from '../../packages/desktop/app/main/ai/sdk-background-tools';
import { createPowerShellToolDefinition } from '@earendil-works/pi-coding-agent';
const result = (text: string): JobResult => ({ content: [{ type: 'text', text }] });

describe('conversation-owned native jobs', () => {
  it('returns before completion, keeps unread output and enforces ownership', async () => {
    let finish!: (value: JobResult) => void;
    let emit!: (value: JobResult) => void;
    const jobs = new BackgroundJobRegistry();
    const job = jobs.start('owner', 'pwsh', async (_signal, update) => {
      emit = update; return new Promise<JobResult>(resolve => { finish = resolve; });
    });
    expect(job.status).toBe('running'); expect(jobs.list('other')).toEqual([]);
    expect(() => jobs.read(job.id, 'other')).toThrow('当前会话');
    expect(() => jobs.kill(job.id, 'other')).toThrow('当前会话');
    await vi.waitFor(() => expect(emit).toBeTypeOf('function'));
    emit(result('first\n')); expect(jobs.read(job.id, 'owner').output).toBe('first\n');
    emit(result('first\nsecond\n')); expect(jobs.read(job.id, 'owner').output).toBe('second\n');
    finish(result('first\nsecond\nlast'));
    expect((await jobs.wait(job.id, 'owner')).status).toBe('completed');
    expect(jobs.read(job.id, 'owner').output).toBe('last');
    expect(jobs.read(job.id, 'owner').output).toBe('');
  });
  it('retains failed output, bounds retained text and sends one completion notification', async () => {
    const notify = vi.fn(); const jobs = new BackgroundJobRegistry(notify);
    const job = jobs.start('owner', 'pwsh', async (_signal, update) => { update(result('x'.repeat(100000))); throw new Error('Command exited with code 7'); });
    await jobs.wait(job.id, 'owner');
    const read = jobs.read(job.id, 'owner');
    expect(read.status).toBe('failed'); expect(read.error).toContain('code 7');
    expect(read.truncated).toBe(true); expect(read.output.length).toBe(65536);
    await vi.waitFor(() => expect(notify).toHaveBeenCalledOnce());
  });
  it('does not claim cancellation until cleanup settles and leaves another conversation running', async () => {
    let cleaned!: () => void; let release!: () => void;
    const cleanup = new Promise<void>(resolve => { release = resolve; });
    const jobs = new BackgroundJobRegistry();
    const a = jobs.start('a', 'pwsh', (signal, update) => new Promise<JobResult>(resolve => {
      signal.addEventListener('abort', () => { void cleanup.then(() => { update(result('cleaned')); cleaned(); resolve(result('cleaned')); }); });
    }));
    const b = jobs.start('b', 'pwsh', signal => new Promise<JobResult>(resolve => { signal.addEventListener('abort', () => resolve(result('b stopped'))); }));
    cleaned = vi.fn(); await Promise.resolve();
    const stopping = jobs.stopConversation('a');
    expect(jobs.list('a')[0]!.status).toBe('stopping');
    expect((await jobs.wait(a.id, 'a', 1)).status).toBe('stopping');
    expect(jobs.list('b')[0]!.status).toBe('running');
    release(); await stopping;
    expect(jobs.list('a')[0]!.status).toBe('killed'); expect(cleaned).toHaveBeenCalledOnce();
    await jobs.removeConversation('b'); expect(jobs.list('b')).toEqual([]);
    expect(() => jobs.read(b.id, 'b')).toThrow();
  });
  it('interrupts a waiting read without abandoning the underlying job', async () => {
    const jobs = new BackgroundJobRegistry();
    const job = jobs.start('owner', 'pwsh', signal => new Promise<JobResult>(resolve => { signal.addEventListener('abort', () => resolve(result('stopped'))); }));
    await Promise.resolve();
    const controller = new AbortController();
    const waiting = jobs.wait(job.id, 'owner', 30000, controller.signal); controller.abort(new Error('read aborted'));
    await expect(waiting).rejects.toThrow('read aborted'); expect(jobs.list('owner')[0]!.status).toBe('running');
    await jobs.removeConversation('owner');
  });
  it('targets a late stop to the jobs of its invocation', async () => {
    const jobs = new BackgroundJobRegistry();
    const run = (signal: AbortSignal) => new Promise<JobResult>(resolve => signal.addEventListener('abort', () => resolve(result('stopped'))));
    const old = jobs.start('owner', 'pwsh', run, 'old');
    const current = jobs.start('owner', 'pwsh', run, 'current');
    await Promise.resolve(); await jobs.stopConversation('owner', 'old');
    expect(jobs.list('owner').find(job => job.id === old.id)?.status).toBe('killed');
    expect(jobs.list('owner').find(job => job.id === current.id)?.status).toBe('running');
    await jobs.removeConversation('owner');
  });
  it('wraps the maintained Pi shell, supports its background receipt and job tools', async () => {
    const jobs = new BackgroundJobRegistry(); let exit!: () => void;
    const native = createPowerShellToolDefinition(process.cwd(), { exposeSessionEnvironment: false, operations: { exec: async (_command, _cwd, options) => {
      options.onData(Buffer.from('native output'));
      await new Promise<void>(resolve => { exit = resolve; }); return { exitCode: 0 };
    } } });
    const shell = withBackgroundShell(native, jobs, 'owner');
    const callSignal = new AbortController();
    const receipt = await shell.execute('call', { command: 'command', run_in_background: true }, callSignal.signal, undefined, {} as never);
    const id = receipt.details.jobId; callSignal.abort();
    await vi.waitFor(() => expect(exit).toBeTypeOf('function'));
    const tools = createBackgroundTools(jobs, 'owner');
    const output = await tools.find(tool => tool.name === 'job_output')!.execute('read', { job_id: id }, new AbortController().signal, undefined, {} as never);
    expect(JSON.stringify(output.content)).toContain('native output'); expect(JSON.stringify(output.content)).toContain('running');
    exit(); await jobs.wait(id, 'owner'); expect(jobs.list('owner')[0]!.status).toBe('completed');
  });
});
