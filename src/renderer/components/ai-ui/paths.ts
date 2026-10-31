const normalized = (value: string) => value.replace(/\\/g, '/').replace(/\/$/, '');
export function abbreviateHomePath(path: string, home?: string): string {
  if (!home) return path;
  const value = normalized(path), root = normalized(home);
  return value === root ? '~' : value.startsWith(`${root}/`) ? `~/${value.slice(root.length + 1)}` : path;
}
export function relativizeToCwd(path: string, cwd?: string): string {
  if (!cwd) return path;
  const value = normalized(path), root = normalized(cwd);
  return value.startsWith(`${root}/`) ? value.slice(root.length + 1) : value === root ? '.' : path;
}
export function resolveWorkspacePath(cwd: string | undefined, path: string): string {
  if (!cwd || /^(?:[A-Za-z]:[\\/]|[\\/])/.test(path)) return path;
  return `${normalized(cwd)}/${path}`;
}
