import type { BrowserWindow } from 'electron';
import { app, dialog, nativeImage } from 'electron';
import { basename, extname } from 'node:path';
import { stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  isPngIcon,
  validateAppScheme,
  type AppIconRequest,
  type ExtractedAppIcon,
} from '../../shared/app-links';

interface WindowsApplication {
  id: string;
  name: string;
  target?: string;
}

let installedApps = new Map<string, WindowsApplication>();

export async function listInstalledApplications(): Promise<Array<{ id: string; name: string }>> {
  if (process.platform !== 'win32') throw Error('此平台暂不支持读取本机应用列表。');
  const script = `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; $folder=(New-Object -ComObject Shell.Application).NameSpace('shell:AppsFolder'); $items=@(foreach($item in $folder.Items()){ if($item.Path -and $item.Name){ [pscustomobject]@{id=[string]$item.Path;name=[string]$item.Name;target=[string]$item.ExtendedProperty('System.Link.TargetParsingPath')} } }); ConvertTo-Json -InputObject $items -Compress`;
  const { stdout } = await promisify(execFile)(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true, timeout: 15000, maxBuffer: 2 * 1024 * 1024 },
  );
  const entries = JSON.parse(stdout) as WindowsApplication[];
  installedApps = new Map(entries.map((entry) => [entry.id, entry]));
  return [...installedApps.values()]
    .map(({ id, name }) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}

async function installedIcon(entry: WindowsApplication): Promise<Electron.NativeImage> {
  if (entry.target && extname(entry.target).toLowerCase() === '.exe') {
    try {
      const icon = await programIcon(entry.target);
      if (!icon.isEmpty()) return icon;
    } catch {
      /* Packaged apps may expose only a shell identity. */
    }
  }
  const id = Buffer.from(entry.id, 'utf16le').toString('base64');
  const script = `$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class AppShellIcon {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct Info {
    public IntPtr Icon;
    public int Index;
    public uint Attributes;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=260)] public string Name;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=80)] public string Type;
  }
  [DllImport("shell32.dll", CharSet=CharSet.Unicode)]
  public static extern int SHParseDisplayName(string name, IntPtr context, out IntPtr pidl, uint mask, out uint attributes);
  [DllImport("shell32.dll", CharSet=CharSet.Unicode)]
  public static extern IntPtr SHGetFileInfo(IntPtr pidl, uint attributes, out Info info, uint size, uint flags);
  [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr icon);
}
'@
$appId=[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${id}'))
$pidl=[IntPtr]::Zero; $attributes=[uint32]0; $info=New-Object AppShellIcon+Info
try {
  if ([AppShellIcon]::SHParseDisplayName(('shell:AppsFolder\\'+$appId),[IntPtr]::Zero,[ref]$pidl,0,[ref]$attributes) -ne 0) { throw 'Application not found' }
  $null=[AppShellIcon]::SHGetFileInfo($pidl,0,[ref]$info,[Runtime.InteropServices.Marshal]::SizeOf($info),0x108)
  if ($info.Icon -eq [IntPtr]::Zero) { throw 'No icon' }
  $bitmap=[Drawing.Icon]::FromHandle($info.Icon).ToBitmap()
  $stream=[IO.MemoryStream]::new()
  try { $bitmap.Save($stream,[Drawing.Imaging.ImageFormat]::Png); [Console]::Write([Convert]::ToBase64String($stream.ToArray())) }
  finally { $bitmap.Dispose(); $stream.Dispose() }
} finally {
  if ($info.Icon -ne [IntPtr]::Zero) { $null=[AppShellIcon]::DestroyIcon($info.Icon) }
  if ($pidl -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::FreeCoTaskMem($pidl) }
}`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  try {
    const { stdout } = await promisify(execFile)(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: 12000, maxBuffer: 1024 * 1024 },
    );
    return nativeImage.createFromBuffer(Buffer.from(stdout.trim(), 'base64'));
  } catch {
    throw Error('无法读取此应用的图标。请选择其他应用，或从程序文件提取。');
  }
}

async function programIcon(file: string): Promise<Electron.NativeImage> {
  if (
    process.platform === 'win32' &&
    ['.exe', '.dll', '.ico'].includes(extname(file).toLowerCase())
  ) {
    // Shell caches can return a generic executable icon. Read the actual icon
    // resource instead; the encoded path is data, never interpolated PS code.
    const pathData = Buffer.from(file, 'utf16le').toString('base64');
    const script = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Drawing; $path=[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${pathData}')); $icon=$null; $bitmap=$null; $stream=$null; try { $icon=[Drawing.Icon]::ExtractAssociatedIcon($path); if($null -eq $icon){throw 'No icon resource'}; $bitmap=$icon.ToBitmap(); $stream=[IO.MemoryStream]::new(); $bitmap.Save($stream,[Drawing.Imaging.ImageFormat]::Png); [Console]::Write([Convert]::ToBase64String($stream.ToArray())) } finally { foreach($item in @($stream,$bitmap,$icon)){if($null -ne $item){$item.Dispose()}} }`;
    try {
      const { stdout } = await promisify(execFile)(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        { windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024 },
      );
      const extracted = nativeImage.createFromBuffer(Buffer.from(stdout.trim(), 'base64'));
      if (!extracted.isEmpty()) return extracted;
    } catch {
      /* File associations remain a fallback for files without icon resources. */
    }
  }
  return app.getFileIcon(file, { size: 'large' });
}

/** Shell icon lookup reads resources; it never launches the selected program. */
export async function extractAppIcon(
  request: AppIconRequest,
  owner?: BrowserWindow | null,
): Promise<ExtractedAppIcon | null> {
  let icon: Electron.NativeImage;
  let name: string;
  if (request.source === 'application') {
    validateAppScheme(request.scheme);
    const info = await app.getApplicationInfoForProtocol(request.scheme + '://').catch(() => {
      throw Error('未找到此协议对应的本机应用，请选择程序文件提取图标。');
    });
    icon = info.icon;
    // Some protocol registrations return a generic shell icon even when their
    // executable has a proper application resource. Prefer the executable icon.
    if (info.path) {
      try {
        const fileIcon = await programIcon(info.path);
        if (!fileIcon.isEmpty()) icon = fileIcon;
      } catch {
        /* Retain the protocol icon if the executable cannot be inspected. */
      }
    }
    name = info.name;
  } else if (request.source === 'installed') {
    const entry = installedApps.get(request.id);
    if (!entry) throw Error('应用列表已更新，请重新选择。');
    icon = await installedIcon(entry);
    name = entry.name;
  } else if (request.source === 'file') {
    const options: Electron.OpenDialogOptions = {
      title: '选择程序或图标文件',
      properties: ['openFile'],
      filters: [{ name: '程序与图标', extensions: ['exe', 'dll', 'ico', 'lnk'] }],
    };
    const selected = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options);
    if (selected.canceled || !selected.filePaths[0]) return null;
    const file = selected.filePaths[0];
    if (
      !['.exe', '.dll', '.ico', '.lnk'].includes(extname(file).toLowerCase()) ||
      !(await stat(file)).isFile()
    )
      throw Error('请选择本机的程序、快捷方式或 ICO 图标文件。');
    icon = await programIcon(file);
    name = basename(file);
  } else throw Error('不支持的图标来源');
  if (icon.isEmpty()) throw Error('未能提取图标，请换一个程序或图标文件。');
  const value = icon.resize({ width: 64, height: 64, quality: 'best' }).toDataURL();
  if (!isPngIcon(value)) throw Error('提取的图标无效或过大，请换一个文件。');
  return { icon: value, name };
}
