import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { createWindowsShellOperations } from '../../packages/desktop/app/main/ai/windows-shell';

describe.skipIf(process.platform !== 'win32')('direct Windows PowerShell', () => {
  const withShell = async (check: (workspace: string, operations: ReturnType<typeof createWindowsShellOperations>) => Promise<void>) => {
    const workspace = await mkdtemp(join(tmpdir(), 'direct-shell-中文 '));
    const operations = createWindowsShellOperations({ workspace, tempRoot: join(workspace, 'temp'), executionMode: () => 'direct', policy: () => ({ allowWrite: true }) });
    try { await check(workspace, operations); } finally { await rm(workspace, { recursive: true, force: true }); }
  };
  it('writes actual Unicode files, streams output and preserves exit/failure codes', async () => {
    await withShell(async (workspace, operations) => {
      let output = '';
      const run = (command: string) => operations.exec(command, workspace, { onData: chunk => { output += chunk.toString('utf8'); }, timeout: 10 });
      expect((await run("Set-Content -LiteralPath './中文 文件.txt' -Value '真实执行'; Write-Output '中文输出'; exit 7")).exitCode).toBe(7);
      expect(output).toContain('中文输出');
      // Windows PowerShell and PowerShell 7 have different default file encodings.
      expect((await run("Get-Content -LiteralPath './中文 文件.txt'")).exitCode).toBe(0);
      expect(output).toContain('真实执行');
      expect((await run("Write-Error '真实命令失败'; Write-Output 'UNREACHABLE'")).exitCode).not.toBe(0);
      expect(output).not.toContain('UNREACHABLE');
    });
  }, 20000);
  it('uses built-in Windows PowerShell when PowerShell 7 is absent from PATH', async () => {
    const previousPath = process.env.PATH;
    try {
      process.env.PATH = '';
      await withShell(async (workspace, operations) => {
        let output = '';
        expect((await operations.exec("Write-Output 'WINDOWS_PS_FALLBACK'", workspace, { onData: chunk => { output += chunk.toString('utf8'); }, timeout: 10 })).exitCode).toBe(0);
        expect(output).toContain('WINDOWS_PS_FALLBACK');
      });
    } finally { process.env.PATH = previousPath; }
  }, 15000);
  it('reports timeout and cancellation after process termination', async () => {
    await withShell(async (workspace, operations) => {
      await expect(operations.exec('Start-Sleep -Seconds 30', workspace, { onData() {}, timeout: 0.3 })).rejects.toThrow('timed out');
      const controller = new AbortController();
      const run = operations.exec("Write-Output 'READY'; Start-Sleep -Seconds 30", workspace, { onData: () => controller.abort(), signal: controller.signal, timeout: 10 });
      await expect(run).rejects.toThrow('取消');
    });
  }, 15000);
  it('kills descendants as well as the main shell', async () => {
    await withShell(async (workspace, operations) => {
      const marker = join(workspace, 'descendant.txt');
      const childScript = `$ErrorActionPreference='Stop'; while ($true) { [IO.File]::AppendAllText('${marker.replaceAll("'", "''")}','tick'); Start-Sleep -Milliseconds 50 }`;
      const encoded = Buffer.from(childScript, 'utf16le').toString('base64');
      const controller = new AbortController();
      const run = operations.exec(`$shell=Join-Path $PSHOME 'pwsh.exe'; if (!(Test-Path $shell)) { $shell=Join-Path $PSHOME 'powershell.exe' }; Start-Process -FilePath $shell -ArgumentList '-NoProfile -NonInteractive -EncodedCommand ${encoded}' -WindowStyle Hidden; Start-Sleep -Seconds 30`, workspace, { onData() {}, signal: controller.signal, timeout: 12 });
      // Attach rejection immediately while waiting for proof the descendant ran.
      const stopped = expect(run).rejects.toThrow('取消');
      try { await expect.poll(async () => { try { return (await readFile(marker, 'utf8')).includes('tick'); } catch { return false; } }, { timeout: 8000 }).toBe(true); }
      finally { controller.abort(); await stopped; }
      const final = await readFile(marker, 'utf8');
      await new Promise(resolve => setTimeout(resolve, 350));
      expect(await readFile(marker, 'utf8')).toBe(final);
    });
  }, 15000);
  it('rejects direct execution in a read-only conversation', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'direct-readonly-'));
    try {
      const operations = createWindowsShellOperations({ workspace, tempRoot: join(workspace, 'temp'), executionMode: () => 'direct', policy: () => ({ allowWrite: false }) });
      await expect(operations.exec('Write-Output unreachable', workspace, { onData() {} })).rejects.toThrow('只读会话');
    } finally { await rm(workspace, { recursive: true, force: true }); }
  });
  it('uses host network permissions rather than the sandbox network deny policy', async () => {
    const server = createServer(socket => socket.end());
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      await withShell(async (workspace, operations) => {
        const port = (server.address() as { port: number }).port;
        let output = '';
        const result = await operations.exec(`$c=New-Object Net.Sockets.TcpClient; try { $c.Connect('127.0.0.1',${port}); Write-Output 'HOST_NETWORK_OK' } finally { $c.Dispose() }`, workspace, { timeout: 10, onData: chunk => { output += chunk.toString('utf8'); } });
        expect(result.exitCode).toBe(0); expect(output).toContain('HOST_NETWORK_OK');
      });
    } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  }, 15000);
});
