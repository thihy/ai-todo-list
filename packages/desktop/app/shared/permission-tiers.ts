// Permission tier classification for AI tools. The runtime MUST gate every
// tool call through tierFor() before executing — auto runs without prompting,
// notify-undo surfaces an undo toast for 8s, block requires explicit user
// confirmation.
//
// Tool names use the underscored form registered in
// packages/desktop/app/main/ai/runtime.ts registerDomainTools() — keep them in sync.

export const SAFE_TOOLS: ReadonlySet<string> = new Set([
  'automation_list',
  'calendar_lookupHolidays',
  'calendar_listDays',
  'calendar_listTasks',
  'calendar_importHolidays',
  'calendar_scheduleTask',
  'calendar_setDay',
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
  'progress_doc_read',
  'progress_doc_history',
  'progress_doc_readVersion',
  'md_doc_list',
  'md_doc_read',
  'md_doc_history',
  'md_doc_readVersion',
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
  'progress_doc_write',
  'progress_doc_restoreVersion',
  'md_doc_write',
  'md_doc_create',
  'md_doc_restoreVersion',
]);

export const DESTRUCTIVE_TOOLS: ReadonlySet<string> = new Set([
  'appLink_installPreset', 'appLink_save', 'appLink_remove', 'appLink_linkAdd', 'appLink_linkUpdate', 'appLink_linkRemove', 'appLink_open',
  'automation_remove',
  'skill_install',
  'todo_delete',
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
