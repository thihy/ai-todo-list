/** Runs the production adapter in Electron's Node runtime, without app data. */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { getPlatformSupport } from '@microsoft/mxc-sdk/v1';
import { createWindowsShellOperations } from '../packages/desktop/app/main/ai/windows-shell.ts';
import { createPowerShellToolDefinition } from '@earendil-works/pi-coding-agent';
import { BackgroundJobRegistry } from '../packages/desktop/app/main/ai/background-jobs.ts';
import { withBackgroundShell } from '../packages/desktop/app/main/ai/sdk-background-tools.ts';
import type { SandboxNetworkMode } from '../packages/desktop/app/shared/shell-execution.ts';

const support = getPlatformSupport();
if (!support.availableMethods.includes('processcontainer')) {
  console.log(JSON.stringify({ supported: false, reason: support.reason }));
} else {
  const root = await mkdtemp(join(tmpdir(), 'todo-mxc-test-'));
  const workspace = join(root, 'workspace');
  await mkdir(workspace);
  await writeFile(join(root, 'private.txt'), 'original');
  await writeFile(join(workspace, 'existing.txt'), 'old');
  const readable = join(root, 'readonly');
  const writable = join(root, 'writable');
  await mkdir(readable);
  await mkdir(writable);
  await writeFile(join(readable, 'reference.txt'), 'reference');
  let allowWrite = true;
  let networkMode: SandboxNetworkMode = 'offline';
  let selectedTier: string | undefined;
  const operations = createWindowsShellOperations({
    workspace, tempRoot: join(root, 'temp'),
    onIsolationTier: tier => { selectedTier = tier; },
    policy: () => ({ allowWrite, readAllFiles: true, readonlyPaths: [root, join(root, 'missing-skill-root')], writableDirectories: [writable], networkMode }),
  });
  const literal = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const execute = async (command: string, timeout = 15, signal?: AbortSignal) => {
    let output = '';
    const result = await operations.exec(command, workspace, { onData: b => { output += b.toString('utf8'); }, timeout, signal });
    return { ...result, output };
  };
  const checks: string[] = [];
  try {
    const outside = literal(join(root, 'private.txt'));
    const write = await execute(`$ErrorActionPreference='Stop'; Set-Content './inside.txt' '工作区'; Set-Content './existing.txt' 'updated'; [IO.File]::ReadAllText(${outside}) | Out-Null; Write-Output 'OUTSIDE_READ_OK'; try { [IO.File]::WriteAllText(${outside},'changed'); throw 'ESCAPED' } catch { if ($_.Exception.Message -eq 'ESCAPED') { exit 8 }; Write-Output 'OUTSIDE_WRITE_DENIED' }; Write-Output 'WORKSPACE_OK'`);
    assert.equal(write.exitCode, 0, write.output);
    assert.match(write.output, /WORKSPACE_OK/);
    assert.match(write.output, /OUTSIDE_READ_OK/); assert.match(write.output, /OUTSIDE_WRITE_DENIED/);
    assert.equal(await readFile(join(root, 'private.txt'), 'utf8'), 'original');
    assert.match(await readFile(join(workspace, 'inside.txt'), 'utf8'), /工作区/);
    assert.match(await readFile(join(workspace, 'existing.txt'), 'utf8'), /updated/);
    checks.push('workspace write, outside read, outside write denial, Unicode');
    const reference = await execute(`$ErrorActionPreference='Stop'; Get-Content -LiteralPath ${literal(join(readable, 'reference.txt'))}`);
    assert.equal(reference.exitCode, 0, reference.output);
    assert.match(reference.output, /reference/);
    const destination = literal(join(writable, 'external.txt'));
    const externalWrite = await execute(`$ErrorActionPreference='Stop'; Set-Content -LiteralPath ${destination} 'allowed'`);
    assert.equal(externalWrite.exitCode, 0, externalWrite.output);
    assert.match(await readFile(join(writable, 'external.txt'), 'utf8'), /allowed/);
    checks.push('available read roots and missing optional roots');
    allowWrite = false;
    const read = await execute(`$ErrorActionPreference='Stop'; Get-Content './existing.txt'; try { Set-Content './existing.txt' 'changed'; exit 8 } catch { Write-Output 'READONLY_DENIED' }`);
    assert.equal(read.exitCode, 0, read.output); assert.match(read.output, /updated/); assert.match(read.output, /READONLY_DENIED/);
    const deniedWrite = await execute(`$ErrorActionPreference='Stop'; try { Set-Content -LiteralPath ${destination} 'unexpected'; exit 8 } catch { Write-Output 'EXTERNAL_WRITE_DENIED' }`);
    assert.equal(deniedWrite.exitCode, 0, deniedWrite.output);
    assert.match(deniedWrite.output, /EXTERNAL_WRITE_DENIED/);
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
      const nonLoopbackAddress = Object.values(networkInterfaces()).flat().find(item => item?.family === 'IPv4' && !item.internal)?.address;
      if (nonLoopbackAddress) {
        const listener = createServer(socket => socket.destroy());
        await new Promise<void>(resolve => listener.listen(0, nonLoopbackAddress, resolve));
        try {
          const otherPort = (listener.address() as { port: number }).port;
          const denied = await execute(`$c = New-Object Net.Sockets.TcpClient; try { $t=$c.ConnectAsync(${literal(nonLoopbackAddress)},${otherPort}); if ($t.Wait(1500) -and $c.Connected) { exit 8 }; Write-Output 'NON_LOOPBACK_DENIED' } catch { Write-Output 'NON_LOOPBACK_DENIED' } finally { $c.Dispose() }`);
          assert.equal(denied.exitCode, 0, denied.output); assert.match(denied.output, /NON_LOOPBACK_DENIED/);
        } finally { await new Promise<void>(resolve => listener.close(() => resolve())); }
      }
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
    checks.push('network denial');
    const offlineTier = selectedTier;
    networkMode = 'outbound';
    if (offlineTier === 'base-container') {
      const outbound = await execute("Write-Output 'OUTBOUND_POLICY_STARTED'");
      assert.equal(outbound.exitCode, 0, outbound.output);
      assert.match(outbound.output, /OUTBOUND_POLICY_STARTED/);
      checks.push('outbound policy starts in native MXC');
    } else {
      await assert.rejects(execute("Write-Output 'OUTBOUND_POLICY_STARTED'"), /仅启用离线兼容模式/);
      checks.push('outbound policy rejected on compatibility tier');
    }
    networkMode = 'offline';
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
    console.log(JSON.stringify({ supported: true, tier: offlineTier, checks }));
  } finally { await rm(root, { recursive: true, force: true }); }
}
