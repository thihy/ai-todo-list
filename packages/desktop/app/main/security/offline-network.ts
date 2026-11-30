import { app, session, type Session } from 'electron';
import { Socket } from 'node:net';
import { Socket as DatagramSocket } from 'node:dgram';
import { syncBuiltinESMExports } from 'node:module';
import dns from 'node:dns';
import { isAllowedResourceUrl, isLoopbackHost, assertLoopbackUrl, OFFLINE_POLICY_MESSAGE } from '../../shared/network-policy';
import { isModelRequestHost, isModelRequestUrl } from './model-network';

let installed = false;
/** Enforce both Chromium and Node transports, not only visible UI controls. */
export function installOfflineNetworkPolicy(): void {
  if (installed) return;
  installed = true;
  const originalConnect = Socket.prototype.connect;
  Socket.prototype.connect = function (this: Socket, ...args: unknown[]) {
    // Node's net.connect also passes its normalized [options, callback] tuple.
    const values = Array.isArray(args[0]) ? args[0] : args;
    const options = values[0];
    if (typeof options === 'object' && options !== null) {
      const address = options as { path?: string; host?: string; port?: number };
      if (address.path) {
        const pipe = address.path.replace(/\//g, '\\');
        if (pipe.startsWith('\\\\') && !pipe.startsWith('\\\\.\\pipe\\')) throw new Error(OFFLINE_POLICY_MESSAGE);
      } else {
        const host = address.host ?? 'localhost';
        if (!isLoopbackHost(host) && !isModelRequestHost(host, Number(address.port))) throw new Error(OFFLINE_POLICY_MESSAGE);
        if (address.host?.toLowerCase() === 'localhost') address.host = '127.0.0.1';
      }
    } else if (typeof options === 'number') {
      if (typeof values[1] === 'string' && !isLoopbackHost(values[1]) && !isModelRequestHost(values[1], options)) throw new Error(OFFLINE_POLICY_MESSAGE);
      if (values[1] === 'localhost') values[1] = '127.0.0.1';
    } else if (typeof options === 'string' && options.startsWith('\\\\') && !options.startsWith('\\\\.\\pipe\\')) {
      throw new Error(OFFLINE_POLICY_MESSAGE);
    }
    return Reflect.apply(originalConnect, this, args);
  } as typeof Socket.prototype.connect;
  // No application feature needs UDP. Disable it rather than permit a DNS or
  // telemetry bypass around the TCP destination restriction.
  DatagramSocket.prototype.send = function () { throw new Error(OFFLINE_POLICY_MESSAGE); } as typeof DatagramSocket.prototype.send;
  const lookup = dns.lookup;
  const numericHost = (host: string) => {
    const value = host.toLowerCase().replace(/^\[|\]$/g, '');
    return value === 'localhost' ? '127.0.0.1' : value;
  };
  dns.lookup = function (host: string, ...args: unknown[]) {
    if (!isLoopbackHost(host) && !isModelRequestHost(host)) throw new Error(OFFLINE_POLICY_MESSAGE);
    return Reflect.apply(lookup, dns, [numericHost(host), ...args]);
  } as typeof dns.lookup;
  const lookupAsync = dns.promises.lookup;
  dns.promises.lookup = ((host: string, options?: unknown) => {
    if (!isLoopbackHost(host) && !isModelRequestHost(host)) return Promise.reject(new Error(OFFLINE_POLICY_MESSAGE));
    return Reflect.apply(lookupAsync, dns.promises, [numericHost(host), options]);
  }) as typeof dns.promises.lookup;
  for (const name of ['resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveCaa', 'resolveCname', 'resolveMx', 'resolveNaptr', 'resolveNs', 'resolvePtr', 'resolveSoa', 'resolveSrv', 'resolveTxt', 'reverse']) {
    (dns as unknown as Record<string, unknown>)[name] = () => { throw new Error(OFFLINE_POLICY_MESSAGE); };
    (dns.promises as unknown as Record<string, unknown>)[name] = async () => { throw new Error(OFFLINE_POLICY_MESSAGE); };
  }
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!isModelRequestUrl(url)) assertLoopbackUrl(url);
    // Do not let responses redirect model credentials or requests elsewhere.
    return originalFetch(input, { ...init, redirect: 'error' });
  };
  syncBuiltinESMExports();

  for (const flag of [
    'disable-background-networking',
    'disable-component-update',
    'disable-domain-reliability',
    'disable-sync',
    'disable-quic',
    'no-proxy-server',
  ]) app.commandLine.appendSwitch(flag);
  const protect = (target: Session) => {
    // Keep Chromium independent of system and PAC proxy settings, including
    // sessions created later for embedded document editors.
    void app.whenReady()
      .then(() => target.setProxy({ mode: 'direct' }))
      .catch(error => console.error('Failed to disable Chromium proxy', error));
    target.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !isAllowedResourceUrl(details.url) }));
  };
  app.on('session-created', protect);
  app.on('web-contents-created', (_event, contents) => {
    // Script-initiated popups stay blocked. Clickable web links use their explicit IPC action.
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event, url) => { if (!isAllowedResourceUrl(url)) event.preventDefault(); });
    contents.on('will-redirect', (event, url) => { if (!isAllowedResourceUrl(url)) event.preventDefault(); });
  });
  void app.whenReady().then(() => protect(session.defaultSession));
}
