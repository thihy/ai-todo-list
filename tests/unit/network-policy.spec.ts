import { describe, it, expect } from 'vitest';
import { isLoopbackHost, isLoopbackUrl, isAllowedResourceUrl } from '../../src/shared/network-policy';

describe('fixed loopback-only policy', () => {
  it('allows local service URLs and bundled resources', () => {
    for (const host of ['localhost', '127.0.0.1', '127.0.0.2', '::1', '[::1]']) expect(isLoopbackHost(host)).toBe(true);
    for (const url of ['http://127.0.0.1:9999/v1', 'http://localhost:11434', 'http://[::1]:9999/mcp', 'ws://127.0.0.1:9222']) expect(isLoopbackUrl(url)).toBe(true);
    for (const url of ['app://todo-list/index.html', 'file:///C:/app/font.woff2', 'data:image/png;base64,AA==', 'blob:app://todo-list/id', 'attachment://local-image']) expect(isAllowedResourceUrl(url)).toBe(true);
  });
  it('rejects public, LAN, disguised hosts and external nested resources', () => {
    for (const url of ['https://example.com', 'http://192.168.1.1', 'http://10.0.0.1', 'http://127.0.0.1.example.com', 'https://localhost.example.com', 'http://localhost@external.example', 'http://[::ffff:c0a8:101]', 'blob:https://example.com/id', 'file://server/share/file', 'app://external/index.html', 'mailto:user@example.com']) expect(isAllowedResourceUrl(url), url).toBe(false);
  });
});
