// Permission tier classification for AI tools. The runtime MUST gate every
// tool call through tierFor() before executing — auto runs without prompting,
// notify-undo surfaces an undo toast for 8s, block requires explicit user
// confirmation.
//
// Tool names use the underscored form registered in
// src/main/ai/runtime.ts registerDomainTools() — keep them in sync.

/** Only the bundled, authenticated canvas tools are trusted product actions.
 * Workspace file/shell permissions do not apply to native canvas editing. */
export const INTERNAL_DRAWING_TOOLS: ReadonlySet<string> = new Set([
  'mcp__drawing__get_current', 'mcp__drawing__list_drawings', 'mcp__drawing__activate',
  'mcp__drawing__get_context', 'mcp__drawing__get_actions', 'mcp__drawing__read_elements',
  'mcp__drawing__get_operation', 'mcp__drawing__render_snapshot',
  'mcp__drawing__apply_operations', 'mcp__drawing__restore_checkpoint', 'mcp__drawing__execute_action',
]);
export const SAFE_TOOLS: ReadonlySet<string> = new Set([
  ...INTERNAL_DRAWING_TOOLS,
  'automation_list',
  'skill_list',
  'appLink_list', 'appLink_presets', 'appLink_discover', 'appLink_inspectProtocol', 'appLink_preview', 'appLink_linkList',
  'ai_health',
  'ai_models',
  'ai_stats',
  'app_currentContext',
  'conversation_list',
  'conversation_history',
  'todo_list',
  'todo_get',
  'todo_search',
  'todo_stats',
  'todo_restore',
  'content_readBody',
  'content_history',
  'drawing_list',
  'mcp__drawing__get_current',
  'mcp__drawing__list_drawings',
  'mcp__drawing__activate',
  'mcp__drawing__get_context',
  'mcp__drawing__get_actions',
  'mcp__drawing__read_elements',
  'mcp__drawing__get_operation',
  'mcp__drawing__render_snapshot',
  'read',
  'read_image',
  'grep',
  'glob',
]);

export const NOTIFY_UNDO_TOOLS: ReadonlySet<string> = new Set([
  'todo_metadata',
  'automation_save',
  'todo_create',
  'todo_update',
  'todo_batchUpdate',
  'todo_planForToday',
  'todo_unplan',
  'subtasks_add',
  'subtasks_complete',
  'content_writeBody',
  'drawing_save',
  'drawing_setThumb',
  // AI 画流程图：新建/追加元素，不覆盖既有场景。与 drawing_save 同级 ——
  // 破坏性的只有 drawing_delete。
  'drawing_draw',
]);

export const DESTRUCTIVE_TOOLS: ReadonlySet<string> = new Set([
  'appLink_installPreset', 'appLink_save', 'appLink_remove', 'appLink_linkAdd', 'appLink_linkUpdate', 'appLink_linkRemove', 'appLink_open',
  'automation_remove',
  'skill_install',
  'todo_delete',
  'drawing_delete',
  'content_restoreVersion',

  'write',
  'edit',
  'bash',
  'pwsh',
]);

export type PermissionTier = 'auto' | 'notify-undo' | 'block';

/** Unknown tools default to block (the conservative tier). */
export function tierFor(tool: string): PermissionTier {
  if (SAFE_TOOLS.has(tool)) return 'auto';
  if (NOTIFY_UNDO_TOOLS.has(tool)) return 'notify-undo';
  if (DESTRUCTIVE_TOOLS.has(tool)) return 'block';
  return 'block';
}
