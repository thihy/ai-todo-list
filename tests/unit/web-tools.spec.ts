import { describe, expect, it, vi } from 'vitest';
vi.mock('node:dns/promises', () => ({ lookup: async () => [{ address: '93.184.216.34' }] }));
import { fetchWebPage } from '../../packages/desktop/app/main/ai/web-tools';
describe('application web tools', () => {
  it('reads public text and keeps status and truncation metadata', async () => {
    const fetcher = vi.fn(async () => new Response('<html><script>unsafe()</script><p>参考资料</p></html>', { headers: { 'content-type': 'text/html' } }));
    expect(await fetchWebPage('https://example.test/page', undefined, fetcher)).toMatchObject({ url: 'https://example.test/page', statusCode: 200, truncated: false, text: '参考资料' });
  });
  it('rejects local endpoints and redirects to private networks', async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/private' } }));
    await expect(fetchWebPage('http://127.0.0.1/', undefined, fetcher)).rejects.toThrow('私有网络');
    expect(fetcher).not.toHaveBeenCalled();
    await expect(fetchWebPage('https://example.test/', undefined, fetcher)).rejects.toThrow('私有网络');
    await expect(fetchWebPage('file:///private', undefined, fetcher)).rejects.toThrow('HTTP(S)');
  });
});
