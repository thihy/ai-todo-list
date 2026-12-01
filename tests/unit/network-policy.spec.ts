import { describe, it, expect } from 'vitest';
import {
  isLoopbackUrl,
  parseModelEndpoint,
} from '../../packages/desktop/app/shared/network-policy';

describe('configured model endpoint', () => {
  it('accepts local, LAN, and internet HTTP(S) destinations', () => {
    for (const url of [
      'https://api.example.com/v1',
      'http://192.168.1.2:8080/v1',
      'http://[::1]:11434',
    ]) {
      expect(parseModelEndpoint(url).href).toContain(url);
    }

    for (const url of [
      'file:///secret',
      'ws://example.com',
      'https://key@example.com',
      'https://example.com/v1?key=value',
    ]) {
      expect(() => parseModelEndpoint(url)).toThrow();
    }
  });

  it('keeps link metadata resolution loopback-only', () => {
    for (const url of [
      'http://127.0.0.1:9999/v1',
      'http://localhost:11434',
      'http://[::1]:9999/mcp',
    ]) {
      expect(isLoopbackUrl(url)).toBe(true);
    }

    for (const url of [
      'https://example.com',
      'http://192.168.1.1',
      'http://127.0.0.1.example.com',
      'https://localhost@example.com',
    ]) {
      expect(isLoopbackUrl(url), url).toBe(false);
    }
  });
});
