/** Fixed application policy. Permission presets cannot widen network access. */
export const OFFLINE_POLICY_MESSAGE = '离线安全策略：仅允许本机回环通信，禁止外网和局域网连接。';

export function isLoopbackHost(host: string): boolean {
  const value = host.toLowerCase().replace(/^\[|\]$/g, '');
  return value === 'localhost' || value === '::1'
    || /^127(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(value) && value.split('.').every(part => Number(part) <= 255);
}

export function isLoopbackUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) && isLoopbackHost(url.hostname);
  } catch { return false; }
}

export function isAllowedResourceUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol === 'blob:') return isAllowedResourceUrl(url.pathname);
    if (url.protocol === 'file:') return !url.hostname; // Reject network shares.
    if (url.protocol === 'app:') return url.hostname === 'todo-list';
    return ['data:', 'attachment:', 'about:', 'devtools:'].includes(url.protocol) || isLoopbackUrl(value);
  } catch { return false; }
}

export function assertLoopbackUrl(value: string): void {
  if (!isLoopbackUrl(value)) throw new Error(OFFLINE_POLICY_MESSAGE);
}
