import type { AICapabilityPack, AIMcpServerContribution } from '@ai-todo/contracts';
import type { MindMapToolDependencies } from './canvas.js';
import { startMindMapMcpServer } from './mcp-server.js';
import {
  mindMapPromptFragment,
  mindMapSkill,
  mindMapToolDescriptors,
} from '../protocol/index.js';

export interface MindMapAICapabilityDependencies extends MindMapToolDependencies {}

export function createMindMapMcpContribution(
  dependencies: MindMapAICapabilityDependencies,
): AIMcpServerContribution {
  return {
    id: 'editor-mindmap-mcp',
    name: 'todo-live-mindmap',
    version: '1.0.0',
    toolPrefix: '',
    permissionTier: () => 'auto',
    start: () => startMindMapMcpServer(dependencies),
  };
}

export function createMindMapAICapabilityPack(
  dependencies: MindMapAICapabilityDependencies,
): AICapabilityPack {
  return {
    prompts: [mindMapPromptFragment],
    skills: [mindMapSkill],
    presentations: [
      {
        id: 'editor-mindmap-get-context',
        toolName: mindMapToolDescriptors.getContext.name,
        presentCall: args => ({
          toolName: mindMapToolDescriptors.getContext.name,
          arguments: args,
        }),
        presentResult: (_args, result) => (
          result.isError ? { ok: false, error: result.error } : result.value
        ),
      },
      {
        id: 'editor-mindmap-review-proposal',
        toolName: mindMapToolDescriptors.reviewProposal.name,
        presentCall: args => ({
          toolName: mindMapToolDescriptors.reviewProposal.name,
          arguments: args,
        }),
        presentResult: (_args, result) => (
          result.isError ? { ok: false, error: result.error } : result.value
        ),
      },
    ],
    mcpServers: [createMindMapMcpContribution(dependencies)],
  };
}
