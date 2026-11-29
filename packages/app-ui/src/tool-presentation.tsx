import React, { createContext, useContext } from 'react';
import type { AIToolPresentationProps } from '@ai-todo/contracts';

export type ToolPresentationComponent =
  React.ComponentType<AIToolPresentationProps>;

type ToolPresentationRegistry = Readonly<
  Record<string, ToolPresentationComponent>
>;

const ToolPresentationContext =
  createContext<ToolPresentationRegistry>({});

export const ToolPresentationProvider: React.FC<{
  readonly components: ToolPresentationRegistry;
  readonly children: React.ReactNode;
}> = ({ components, children }) => (
  <ToolPresentationContext.Provider value={components}>
    {children}
  </ToolPresentationContext.Provider>
);

export function useToolPresentation(
  toolName: string,
): ToolPresentationComponent | null {
  return useContext(ToolPresentationContext)[toolName] ?? null;
}
