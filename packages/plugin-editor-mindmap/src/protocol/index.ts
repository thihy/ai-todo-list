import type {
  AIPromptFragmentContribution,
  AISkillContribution,
} from '@ai-todo/contracts';

export * from './parser.js';

export const mindMapToolDescriptors = {
  getContext: {
    name: 'mindmap_getContext',
    description: 'Read the current editable mind map and selected branch with stable topic IDs. Call before mindmap_reviewProposal to get the current revision. Does not open or change documents.',
    parameters: {},
  },
  reviewProposal: {
    name: 'mindmap_reviewProposal',
    description: 'Show a mind map proposal for the user to review in the editor, without applying it. First call mindmap_getContext. Expand payload is a JSON array of {title,children}; edit payload is a JSON array of {kind:"rename",id,title}, {kind:"move",id,parentId}, {kind:"reorder",id,childIds}, or {kind:"style",id,fillColor?,color?}. Appearance payload is a JSON object {layout?,theme?,branchColors?,reason}. Do not claim that a staged proposal was applied.',
    parameters: {
      revision: {
        type: 'string',
        required: true,
        description: 'Revision returned by mindmap_getContext',
      },
      mode: {
        type: 'string',
        required: true,
        enum: ['expand', 'edit', 'appearance'],
      },
      payload: {
        type: 'string',
        required: true,
        description: 'JSON proposal using the selected mode',
      },
    },
  },
} as const;

export const mindMapPromptFragment:
AIPromptFragmentContribution = {
  id: 'editor-mindmap-prompt',
  order: 110,
  content: [
    '辅助设计当前思维导图时，先用 `mindmap_getContext` 读取当前主题、标题大纲和实时版本。',
    '用 `mindmap_reviewProposal` 把待确认的增补、编辑或整图样式建议交给编辑器预览。',
    '返回 pending_user_review 时提醒用户到画布确认。版本或选区变化后必须重新读取上下文，不要通过写文件绕过画布预览。',
  ].join('\n'),
};

export const mindMapSkill: AISkillContribution = {
  id: 'editor-mindmap-tools',
  name: 'mind-map-tools',
  description: 'Read, review, and edit the live mind map through the editor-owned tools.',
  instructions: mindMapPromptFragment.content,
  userInvocable: false,
};
