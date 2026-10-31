/** Runs the production adapter in Electron's Node runtime, without app data. */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { getPlatformSupport } from '@microsoft/mxc-sdk/v1';
import { createWindowsShellOperations } from '../src/main/ai/windows-shell.ts';
import { createPowerShellToolDefinition } from '@earendil-works/pi-coding-agent';
import { BackgroundJobRegistry } from '../src/main/ai/background-jobs.ts';
import { withBackgroundShell } from '../src/main/ai/sdk-background-tools.ts';

const support = getPlatformSupport();
if (!support.availableMethods.includes('processcontainer')) {
  console.log(JSON.stringify({ supported: false, reason: support.reason }));
} else {
  const root = await mkdtemp(join(tmpdir(), 'todo-mxc-test-'));
  const workspace = join(root, 'workspace');
  await mkdir(workspace);
  await writeFile(join(root, 'private.txt'), 'original');
  await writeFile(join(workspace, 'existing.txt'), 'old');
  let allowWrite = true;
  const operations = createWindowsShellOperations({ workspace, tempRoot: join(root, 'temp'), policy: () => ({ allowWrite }) });
  const literal = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const execute = async (command: string, timeout = 15, signal?: AbortSignal) => {
    let output = '';
    const result = await operations.exec(command, workspace, { onData: b => { output += b.toString('utf8'); }, timeout, signal });
    return { ...result, output };
  };
  const checks: string[] = [];
  try {
    const outside = literal(join(root, 'private.txt'));
    const write = await execute(`$ErrorActionPreference='Stop'; Set-Content './inside.txt' '工作区'; Set-Content './existing.txt' 'updated'; foreach ($action in @('read','write')) { try { if ($action -eq 'read') { [IO.File]::ReadAllText(${outside}) } else { [IO.File]::WriteAllText(${outside},'changed') }; throw 'ESCAPED' } catch { if ($_.Exception.Message -eq 'ESCAPED') { exit 8 }; Write-Output ($action + '_DENIED') } }; Write-Output 'WORKSPACE_OK'`);
    assert.equal(write.exitCode, 0, write.output);
    assert.match(write.output, /WORKSPACE_OK/);
    assert.match(write.output, /read_DENIED/); assert.match(write.output, /write_DENIED/);
    assert.equal(await readFile(join(root, 'private.txt'), 'utf8'), 'original');
    assert.match(await readFile(join(workspace, 'inside.txt'), 'utf8'), /工作区/);
    assert.match(await readFile(join(workspace, 'existing.txt'), 'utf8'), /updated/);
    checks.push('workspace write, outside read/write denial, Unicode');
    allowWrite = false;
    const read = await execute(`$ErrorActionPreference='Stop'; Get-Content './existing.txt'; try { Set-Content './existing.txt' 'changed'; exit 8 } catch { Write-Output 'READONLY_DENIED' }`);
    assert.equal(read.exitCode, 0, read.output); assert.match(read.output, /updated/); assert.match(read.output, /READONLY_DENIED/);
    checks.push('live read-only policy');
    assert.equal((await execute("Write-Output 'EXIT_TEST'; exit 7")).exitCode, 7);
    checks.push('nonzero exit');
    await assert.rejects(execute('Start-Sleep -Seconds 30', 1), /timed out/);
    checks.push('timeout');
    const controller = new AbortController();
    const running = execute("Write-Output 'READY'; Start-Sleep -Seconds 30", 15, controller.signal);
    const timer = setTimeout(() => controller.abort(), 1000);
    try { await assert.rejects(running, /abort/i); } finally { clearTimeout(timer); }
    checks.push('cancellation');
    const server = createServer(socket => { socket.destroy(); });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const port = (server.address() as { port: number }).port;
      const network = await execute(`$c = New-Object Net.Sockets.TcpClient; try { $t=$c.ConnectAsync('127.0.0.1',${port}); if ($t.Wait(1500) -and $c.Connected) { exit 8 }; Write-Output 'NETWORK_DENIED' } catch { Write-Output 'NETWORK_DENIED' } finally { $c.Dispose() }`);
      assert.equal(network.exitCode, 0, network.output); assert.match(network.output, /NETWORK_DENIED/);
    } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
    checks.push('network denial');
    allowWrite = true;
    const jobs = new BackgroundJobRegistry();
    const shell = withBackgroundShell(createPowerShellToolDefinition(workspace, { operations, exposeSessionEnvironment: false }), jobs, 'probe');
    const marker = join(workspace, 'descendant.txt');
    const childCode = `$ErrorActionPreference='Stop'; while ($true) { [IO.File]::AppendAllText(${literal(marker)},'tick'); Start-Sleep -Milliseconds 100 }`;
    const encoded = Buffer.from(childCode, 'utf16le').toString('base64');
    const script = `$p=New-Object Diagnostics.ProcessStartInfo; $p.FileName=(Join-Path $PSHOME 'pwsh.exe'); if (-not (Test-Path $p.FileName)) { $p.FileName=(Join-Path $PSHOME 'powershell.exe') }; $p.Arguments='-NoLogo -NoProfile -NonInteractive -EncodedCommand ${encoded}'; $p.UseShellExecute=$false; $p.CreateNoWindow=$true; [void][Diagnostics.Process]::Start($p); Write-Output 'BG_READY'; Start-Sleep -Seconds 30`;
    const caller = new AbortController();
    const receipt = await shell.execute('bg', { command: script, run_in_background: true }, caller.signal, undefined, {} as never);
    const jobId = receipt.details.jobId;
    caller.abort();
    try {
      let ready = false;
      for (let n = 0; n < 50 && !ready; n++) {
        try { ready = (await readFile(marker, 'utf8')).includes('tick'); } catch { /* wait for the actual child to start */ }
        if (!ready) await new Promise(resolve => setTimeout(resolve, 100));
      }
      const backgroundOutput = jobs.read(jobId, 'probe');
      assert.ok(ready, JSON.stringify(backgroundOutput));
      assert.equal(jobs.list('probe')[0]!.status, 'running');
      assert.match(backgroundOutput.output, /BG_READY/);
      await jobs.stopConversation('probe');
      assert.equal(jobs.list('probe')[0]!.status, 'killed');
      const stopped = await readFile(marker, 'utf8');
      await new Promise(resolve => setTimeout(resolve, 500));
      assert.equal(await readFile(marker, 'utf8'), stopped, 'descendant continued after cancellation');
    } finally { await jobs.removeConversation('probe'); }
    checks.push('background shell cancellation and descendant cleanup');
    assert.deepEqual(await readdir(join(root, 'temp')), []);
    checks.push('temporary directory cleanup');
    console.log(JSON.stringify({ supported: true, tier: support.isolationTier, checks }));
  } finally { await rm(root, { recursive: true, force: true }); }
}
