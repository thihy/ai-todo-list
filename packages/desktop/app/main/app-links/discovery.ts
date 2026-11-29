import { app, shell } from 'electron';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  APP_LINK_PRESETS,
  validateAppScheme,
  type LinkAppEntry,
  type LinkDiscovery,
} from '../../shared/app-links';

export function registrySchemes(output: string): string[] {
  return [
    ...new Set(
      [...output.matchAll(/^HKEY_CLASSES_ROOT\\([^\\\r\n]+)\s*$/gm)].map((match) =>
        match[1]!.trim().toLowerCase(),
      ),
    ),
  ].filter((scheme) => {
    try {
      validateAppScheme(scheme);
      return true;
    } catch {
      return false;
    }
  });
}

export async function discoverApplications(
  existing: LinkAppEntry[],
  signal?: AbortSignal,
): Promise<LinkDiscovery> {
  signal?.throwIfAborted();
  if (process.platform !== 'win32')
    return {
      supported: false,
      candidates: [],
      message: '此平台暂不支持本机协议扫描，可从模板创建或手动配置应用。',
    };
  // Immediate keys only: recursive reg.exe /s also walks unrelated COM objects.
  const script = `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; $root=[Microsoft.Win32.Registry]::ClassesRoot; foreach($name in $root.GetSubKeyNames()) { if($name -notmatch '^[a-zA-Z][a-zA-Z0-9+.-]{1,63}$') { continue }; $key=$null; try { $key=$root.OpenSubKey($name); if($null -ne $key -and $key.GetValueNames() -contains 'URL Protocol') { [Console]::WriteLine('HKEY_CLASSES_ROOT\\'+$name) } } catch [System.Security.SecurityException] {} finally { if($null -ne $key) { $key.Dispose() } } }`;
  const { stdout } = await promisify(execFile)(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024, signal },
  );
  signal?.throwIfAborted();
  const candidates = registrySchemes(stdout).map((scheme) => ({
    scheme,
    name: app.getApplicationNameForProtocol(scheme + '://') || scheme,
    configuredId: existing.find((item) => item.scheme === scheme)?.id,
    presetId: APP_LINK_PRESETS.find((item) => item.scheme === scheme)?.id,
  }));
  return { supported: true, candidates, message: `已完成 · 发现 ${candidates.length} 个协议候选` };
}

export async function openApplicationUrl(url: string, scheme: string): Promise<void> {
  validateAppScheme(scheme);
  const parsed = new URL(url);
  if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) {
    await shell.openExternal(url);
    return;
  }
  if (parsed.protocol !== scheme + ':') throw Error('链接协议与应用配置不一致');
  if (!app.getApplicationNameForProtocol(scheme + '://'))
    throw Error('本机没有此协议的处理程序，请安装或检查对应应用');
  await shell.openExternal(url);
}

/** Registration data is evidence for local investigation, NEVER a command to run. */
export async function inspectProtocol(scheme: string, signal?: AbortSignal) {
  validateAppScheme(scheme);
  signal?.throwIfAborted();
  if (process.platform !== 'win32') return { supported: false, scheme, registered: false };
  // The validated scheme contains only [a-z0-9+.-], so it cannot inject a PS literal.
  const script = `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; $key=$null; $command=$null; $icon=$null; try { $key=[Microsoft.Win32.Registry]::ClassesRoot.OpenSubKey('${scheme}'); if($null -eq $key -or $key.GetValueNames() -notcontains 'URL Protocol') { @{registered=$false} | ConvertTo-Json -Compress; exit }; $command=$key.OpenSubKey('shell\\open\\command'); $icon=$key.OpenSubKey('DefaultIcon'); @{registered=$true; command=if($command){$command.GetValue('', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)}else{''}; icon=if($icon){$icon.GetValue('', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)}else{''}} | ConvertTo-Json -Compress } finally { foreach($item in @($icon,$command,$key)){if($null -ne $item){$item.Dispose()}} }`;
  const { stdout } = await promisify(execFile)(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true, timeout: 10000, maxBuffer: 64 * 1024, signal },
  );
  signal?.throwIfAborted();
  const record = JSON.parse(stdout) as { registered: boolean; command?: string; icon?: string };
  return {
    supported: true,
    scheme,
    name: app.getApplicationNameForProtocol(scheme + '://') || scheme,
    source: `HKEY_CLASSES_ROOT\\${scheme}`,
    ...record,
    note: '注册命令和图标路径仅为不可信参考数据，未执行。可按文件访问权限检查应用自带文档或协议处理定义；注册不代表任意 DeepLink 路由都受支持。',
  };
}
