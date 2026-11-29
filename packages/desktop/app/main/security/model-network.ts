import { AsyncLocalStorage } from 'node:async_hooks';
import { parseModelEndpoint } from '../../shared/network-policy';

const destination = new AsyncLocalStorage<URL>();

/** Scope the network exception to a configured model request and its async work. */
export function withModelEndpoint<T>(baseUrl: string, request: () => T): T {
  return destination.run(parseModelEndpoint(baseUrl), request);
}

export function isModelRequestUrl(value: string): boolean {
  const endpoint = destination.getStore();
  return !!endpoint && URL.canParse(value) && new URL(value).origin === endpoint.origin;
}

export function isModelRequestHost(host: string, port?: number): boolean {
  const endpoint = destination.getStore();
  if (!endpoint) return false;
  const normalize = (value: string) => value.toLowerCase().replace(/^\[|\]$/g, '');
  const endpointPort = Number(endpoint.port || (endpoint.protocol === 'https:' ? 443 : 80));
  return normalize(host) === normalize(endpoint.hostname) && (port === undefined || port === endpointPort);
}
