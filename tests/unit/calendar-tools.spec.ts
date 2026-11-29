import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarDayMark } from '@ai-todo/contracts';

vi.mock('electron', () => ({
  app: {},
  BrowserWindow: { getAllWindows: () => [] },
  dialog: {},
}));

import { registerDomainTools } from '../../packages/desktop/app/main/ai/domain-tools';
import type { DomainToolDeps } from '../../packages/desktop/app/main/ai/domain-types';

interface BusinessTool {
  name: string;
  execute: (args: any) => Promise<unknown>;
}

function calendarFixture() {
  let settings = { calendarDays: {} as Record<string, CalendarDayMark> };
  const tasks = [
    { id: 'task-a', kind: 'task', title: '周一任务', status: 'next', plannedFor: '2026-11-30' },
    { id: 'task-b', kind: 'task', title: '周末任务', status: 'doing', plannedFor: '2026-11-28' },
    { id: 'group-a', kind: 'group', title: '分组', status: 'next', plannedFor: '2026-11-30' },
    { id: 'task-c', kind: 'task', title: '未安排任务', status: 'next', plannedFor: null },
  ];
  const repo = {
    list: vi.fn(() => tasks),
    get: vi.fn((id: string) => tasks.find(task => task.id === id)),
    update: vi.fn((id: string, patch: Record<string, unknown>) => {
      const task = tasks.find(item => item.id === id)!;
      return Object.assign(task, patch);
    }),
  };
  const settingsStore = {
    get: vi.fn(() => settings),
    patch: vi.fn((patch: typeof settings) => {
      settings = { ...settings, ...patch };
    }),
  };
  const deps = {
    repo,
    settings: settingsStore,
    conversations: {},
    inbox: {},
    taskMeta: {},
    md: {},
  } as unknown as DomainToolDeps;
  const registered = new Map<string, BusinessTool>();
  registerDomainTools(
    {
      register(definition) {
        const tool = definition as BusinessTool;
        registered.set(tool.name, tool);
        return () => undefined;
      },
    },
    definition => definition,
    deps,
    { get: () => undefined, waterfall: async () => undefined },
  );
  return { registered, repo, settingsStore, getSettings: () => settings };
}

describe('calendar assistant tools', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists weekday defaults and filters to explicitly configured days', async () => {
    const { registered, settingsStore } = calendarFixture();
    settingsStore.patch({
      calendarDays: {
        '2026-11-28': { working: true, label: '补班' },
      },
    });

    const tool = registered.get('calendar_listDays')!;
    const all = await tool.execute({ start: '2026-11-27', end: '2026-11-28' }) as Array<Record<string, unknown>>;
    expect(all).toEqual([
      {
        date: '2026-11-27',
        working: true,
        label: null,
        modified: false,
        source: null,
      },
      {
        date: '2026-11-28',
        working: true,
        label: '补班',
        modified: true,
        source: null,
      },
    ]);

    const modified = await tool.execute({
      start: '2026-11-27',
      end: '2026-11-28',
      modifiedOnly: true,
    }) as Array<Record<string, unknown>>;
    expect(modified.map(day => day.date)).toEqual(['2026-11-28']);
  });

  it('accepts zero to four note characters and keeps the workday property while clearing', async () => {
    const { registered, getSettings } = calendarFixture();
    const setDay = registered.get('calendar_setDay')!;

    await setDay.execute({ date: '2026-11-28', working: true, label: '班' });
    expect(getSettings().calendarDays['2026-11-28']).toEqual({ working: true, label: '班' });

    await setDay.execute({ date: '2026-11-28', label: '' });
    expect(getSettings().calendarDays['2026-11-28']).toEqual({ working: true });

    await expect(setDay.execute({ date: '2026-11-28', label: '一二三四五' }))
      .rejects.toThrow('备注最多 4 个字');

    await setDay.execute({ date: '2026-11-28', reset: true });
    expect(getSettings().calendarDays).not.toHaveProperty('2026-11-28');
  });

  it('lists scheduled real tasks and reschedules only the activation date', async () => {
    const { registered, repo } = calendarFixture();
    const listed = await registered.get('calendar_listTasks')!.execute({
      start: '2026-11-28',
      end: '2026-11-30',
    }) as Array<Record<string, unknown>>;
    expect(listed.map(task => task.id)).toEqual(['task-b', 'task-a']);

    await registered.get('calendar_scheduleTask')!.execute({
      id: 'task-c',
      date: '2026-12-01',
    });
    expect(repo.update).toHaveBeenCalledWith('task-c', { plannedFor: '2026-12-01' });
  });

  it('imports sourced holidays while preserving manual date settings', async () => {
    const { registered, settingsStore, getSettings } = calendarFixture();
    settingsStore.patch({
      calendarDays: {
        '2026-12-01': { working: true, label: '体检' },
        '2026-12-02': {
          working: false,
          label: '旧假',
          source: 'https://example.com/old',
        },
      },
    });

    const result = await registered.get('calendar_importHolidays')!.execute({
      source: 'https://example.com/holidays',
      entriesJson: JSON.stringify([
        { date: '2026-12-01', working: false, label: '元旦' },
        { date: '2026-12-02', working: false, label: '新假' },
      ]),
    }) as Record<string, unknown>;

    expect(result).toEqual({
      source: 'https://example.com/holidays',
      updated: ['2026-12-02'],
      skipped: ['2026-12-01'],
    });
    expect(getSettings().calendarDays).toMatchObject({
      '2026-12-01': { working: true, label: '体检' },
      '2026-12-02': {
        working: false,
        label: '新假',
        source: 'https://example.com/holidays',
      },
    });
  });

  it('queries and filters public holidays online', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify([
      { date: '2026-10-01', localName: '国庆节', global: true, types: ['Public'] },
      { date: '2026-10-02', localName: '地方活动', global: false, types: ['Public'] },
    ]), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const { registered } = calendarFixture();
    const result = await registered.get('calendar_lookupHolidays')!.execute({
      country: 'cn',
      year: 2026,
    }) as Record<string, unknown>;

    expect(fetchMock).toHaveBeenCalledWith(
      'https://date.nager.at/api/v3/PublicHolidays/2026/CN',
      expect.objectContaining({ redirect: 'error' }),
    );
    expect(result).toEqual({
      source: 'https://date.nager.at/api/v3/PublicHolidays/2026/CN',
      holidays: [{ date: '2026-10-01', localName: '国庆节', working: false }],
    });
  });
});
