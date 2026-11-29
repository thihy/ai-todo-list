import { describe, it, expect } from 'vitest';
import { isLoopbackHost, isLoopbackUrl, isAllowedResourceUrl, parseModelEndpoint } from '../../packages/desktop/app/shared/network-policy';
import { isModelRequestHost, isModelRequestUrl, withModelEndpoint } from '../../packages/desktop/app/main/security/model-network';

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

describe('configured model endpoint', () => {
  it('permits HTTP and HTTPS destinations without widening resource access', () => {
    for (const url of ['https://api.example.com/v1', 'http://192.168.1.2:8080/v1', 'http://[::1]:11434']) {
      expect(parseModelEndpoint(url).href).toContain(url);
    }
    for (const url of ['file:///secret', 'ws://example.com', 'https://key@example.com', 'https://example.com/v1?key=value']) {
      expect(() => parseModelEndpoint(url)).toThrow();
    }
  });

  it('scopes the model destination and its port across asynchronous requests', async () => {
    const url = 'https://models.example.com:8443/v1/models';
    const configured = withModelEndpoint('https://models.example.com:8443/v1', async () => {
      await Promise.resolve();
      expect(isModelRequestUrl(url)).toBe(true);
      expect(isModelRequestUrl('http://models.example.com:8443/v1')).toBe(false);
      expect(isModelRequestHost('models.example.com', 8443)).toBe(true);
      expect(isModelRequestHost('models.example.com', 443)).toBe(false);
      expect(isModelRequestHost('other.example.com')).toBe(false);
    });
    expect(isModelRequestUrl(url)).toBe(false);
    await configured;
    expect(isModelRequestUrl(url)).toBe(false);
  });
});
