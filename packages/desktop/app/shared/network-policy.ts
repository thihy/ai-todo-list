/** The updater stays offline; model API traffic is not governed by this policy. */
export const OFFLINE_POLICY_MESSAGE = '离线安全策略：禁止联网请求。';

export const MODEL_ENDPOINT_MESSAGE = '请输入有效的 HTTP 或 HTTPS 模型服务地址。';

export const officeMediaSchemes = ['genoffice-docx-media', 'genoffice-slide-media'];

export function parseModelEndpoint(value: string): URL {
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error(MODEL_ENDPOINT_MESSAGE);
  }
  return url;
}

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
