import type { AIMcpServerContribution } from '@ai-todo/contracts';
import {
  startDrawingMcpServer,
  type DrawingMcpDependencies,
} from './mcp-server.js';
import { parseDrawingApplyArguments } from './arguments.js';

export function createDrawingMcpContribution(
  dependencies: DrawingMcpDependencies,
): AIMcpServerContribution {
  return {
    id: 'editor-drawing-mcp',
    name: 'todo-live-drawing',
    version: '1.0.0',
    toolPrefix: 'mcp__drawing__',
    prepareArguments: (toolName, args) => {
      if (toolName !== 'apply_operations') return args;
      return parseDrawingApplyArguments(args).arguments;
    },
    permissionTier: () => 'auto',
    start: () => startDrawingMcpServer(dependencies),
  };
}
