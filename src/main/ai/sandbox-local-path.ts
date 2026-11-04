import { lstat } from 'node:fs/promises';
import { join, parse, relative, resolve, sep } from 'node:path';

let driveType: ((root: string) => number) | undefined;

/** Check each component before traversing it so a grant cannot make the app
 * contact a network share through a UNC path, mapped drive or junction. */
export async function inspectSandboxDirectory(path: string) {
  const absolute = resolve(path);
  const { root } = parse(absolute);
  if (process.platform === 'win32') {
    if (!/^[a-z]:\\$/i.test(root)) throw new Error('沙箱目录必须位于本地磁盘');
    if (!driveType) {
      const { default: koffi } = await import('koffi');
      driveType = koffi.load('kernel32.dll').func('uint32_t __stdcall GetDriveTypeW(str16 root)');
    }
    const type = driveType!(root);
    if (type === 1) throw Object.assign(new Error('磁盘不存在'), { code: 'ENOENT' });
    if (![2, 3, 6].includes(type)) throw new Error('沙箱目录必须位于本地磁盘');
  }
  let current = root;
  let info = await lstat(root);
  for (const component of relative(root, absolute).split(sep).filter(Boolean)) {
    current = join(current, component);
    info = await lstat(current);
    if (info.isSymbolicLink()) throw new Error(`沙箱目录不能经过链接或联接点：${current}`);
  }
  if (!info.isDirectory()) throw new Error('路径不是目录');
  return absolute;
}
