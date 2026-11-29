// Tier classification: ensures every registered tool has a tier and that
// tier transitions match the policy in design.md §4.

import { describe, it, expect } from 'vitest';
import {
  SAFE_TOOLS,
  NOTIFY_UNDO_TOOLS,
  DESTRUCTIVE_TOOLS,
  tierFor,
} from '../../packages/desktop/app/shared/permission-tiers';
import { createDrawingAICapabilityPack } from '@ai-todo/plugin-editor-drawing/main';

describe('Permission tiers', () => {
  it('safe tools are auto', () => {
    for (const t of SAFE_TOOLS) expect(tierFor(t)).toBe('auto');
  });

  it('notify-undo tools are notify-undo', () => {
    for (const t of NOTIFY_UNDO_TOOLS) expect(tierFor(t)).toBe('notify-undo');
  });

  it('destructive tools are block', () => {
    for (const t of DESTRUCTIVE_TOOLS) expect(tierFor(t)).toBe('block');
  });

  it('disjoint sets', () => {
    const all = new Set<string>();
    for (const t of SAFE_TOOLS) { expect(all.has(t)).toBe(false); all.add(t); }
    for (const t of NOTIFY_UNDO_TOOLS) { expect(all.has(t)).toBe(false); all.add(t); }
    for (const t of DESTRUCTIVE_TOOLS) { expect(all.has(t)).toBe(false); all.add(t); }
  });

  it('unknown tool defaults to block', () => {
    expect(tierFor('not.a.real.tool')).toBe('block');
  });

  it('delete is destructive', () => {
    expect(tierFor('todo_delete')).toBe('block');
    expect(tierFor('content_restoreVersion')).toBe('block');
  });

  it('restore is safe (undo of a delete)', () => {
    expect(tierFor('todo_restore')).toBe('auto');
  });

  it('list/read are safe', () => {
    expect(tierFor('todo_list')).toBe('auto');
    expect(tierFor('todo_get')).toBe('auto');
  });

  it('calendar reads and writes run without an approval prompt', () => {
    for (const tool of [
      'calendar_listDays',
      'calendar_listTasks',
      'calendar_lookupHolidays',
      'calendar_setDay',
      'calendar_importHolidays',
      'calendar_scheduleTask',
    ]) {
      expect(tierFor(tool)).toBe('auto');
    }
  });

  it('the drawing plugin owns its tool permission declarations', () => {
    const pack = createDrawingAICapabilityPack({
      drawings: {} as never,
      host: {} as never,
    });
    expect(pack.tools?.find(tool => tool.name === 'drawing_list')?.permissionTier)
      .toBe('auto');
    expect(pack.tools?.find(tool => tool.name === 'drawing_delete')?.permissionTier)
      .toBe('block');
  });
});
