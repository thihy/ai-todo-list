import React, { createContext, useContext } from 'react';
import type { RendererHostApi } from './host.js';

const RendererHostContext = createContext<RendererHostApi | null>(null);

export const RendererHostProvider: React.FC<{
  host: RendererHostApi;
  children: React.ReactNode;
}> = ({ host, children }) => (
  <RendererHostContext.Provider value={host}>{children}</RendererHostContext.Provider>
);

export function useRendererHost(): RendererHostApi {
  const host = useContext(RendererHostContext);
  if (!host) {
    throw new Error('RendererHostProvider is missing.');
  }
  return host;
}
