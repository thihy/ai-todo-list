// Sidebar — the leftmost navigation rail. VSCode-style ~48px-wide icon
// column with the task entry at the top and the
// user-avatar chip pinned to the bottom. The avatar's popup menu (设置 /
// 关于 / 检查更新 / 退出) opens to the RIGHT of the rail so it can show full
// labels without being clipped by the column edge.
//
// Design intent:
//   - Icon-only items so the rail stays narrow; titles + aria-labels
//     handle accessibility (hover tooltip + screen-reader fallback).
//   - The avatar at the bottom is flex-pushed by .sidebar__spacer —
//     keeping it OUT of the icon-button rhythm (it has a different
//     visual weight, the gradient pill, and a popup menu) so the rail
//     reads as "icons + identity" rather than "all icons".
//   - onSelectFilter triggers App.tsx's listFilter state update + hash
//     sync (same path the Topbar filter buttons use).

import React, { useRef } from 'react';
import type { ListFilter } from '@ai-todo/app-ui';
import { UserMenu } from '../components/UserMenu';
import { useTodos } from '../hooks/useTodoListApi';
import { IconCalendar, IconSettings } from '../components/icons';
import './sidebar-navigation.css';

export const Sidebar: React.FC<{
  listFilter: ListFilter;
  onSelectFilter: (f: ListFilter) => void;
  onOpenSettings: () => void;
  calendarActive?: boolean;
  onOpenCalendar: () => void;
}> = ({ listFilter, onSelectFilter, onOpenSettings, calendarActive, onOpenCalendar }) => {
  const { data } = useTodos({});
  const petToggleBusy = useRef(false);
  const togglePet = async () => {
    if (petToggleBusy.current) return;
    petToggleBusy.current = true;
    try {
      const result = await window.todoList.pet.snapshot();
      if (!result.ok) return;
      const visible = result.data.enabled;
      await window.todoList.pet.configure(visible ? { enabled: false } : { enabled: true, panelOpen: true });
    } finally { petToggleBusy.current = false; }
  };
  const taskViewActive = !calendarActive && ['all', 'today', 'non-today'].includes(listFilter.kind);
  const taskCount = data.filter(t => t.kind !== 'group').length;
  return (
  <nav className="sidebar" aria-label="侧边导航">
    <button
      type="button"
      className={`sidebar__item${taskViewActive ? ' is-active' : ''}`}
      title="任务"
      aria-label="任务"
      aria-current={taskViewActive ? 'page' : undefined}
      onClick={() => onSelectFilter({ kind: 'all' })}
    >
      <Glyph name="list" />
      <span className="sidebar__label">任务</span>
      <span className="sidebar__count">{taskCount}</span>
    </button>
    <button type="button" className={calendarActive ? 'sidebar__item is-active' : 'sidebar__item'}
      aria-label="日历" title="日历" aria-current={calendarActive ? 'page' : undefined}
      onClick={onOpenCalendar}>
      <IconCalendar size={22} /><span className="sidebar__label">日历</span>
    </button>
    <div className="sidebar__spacer" />
    <button type="button" className="sidebar__item" title="显示 / 隐藏桌宠" aria-label="显示 / 隐藏桌宠"
      onClick={() => { void togglePet(); }}>
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <ellipse cx="12" cy="16" rx="5" ry="4" /><ellipse cx="5" cy="9" rx="2" ry="3" /><ellipse cx="10" cy="5.5" rx="2" ry="3" /><ellipse cx="16" cy="5.5" rx="2" ry="3" /><ellipse cx="20" cy="10" rx="2" ry="3" />
      </svg>
      <span className="sidebar__label">宠物</span>
    </button>
    <button type="button" className="sidebar__item" onClick={onOpenSettings} aria-label="设置" title="设置">
      <IconSettings size={22} /><span className="sidebar__label">设置</span>
    </button>
    <div className="sidebar__avatar-slot">
      <UserMenu onOpenSettings={onOpenSettings} />
    </div>
  </nav>
  );
};

const ICONS: Record<string, string> = {
  list: 'M5 6.5H19 M5 12H19 M5 17.5H15',
};

const Glyph: React.FC<{ name: string }> = ({ name }) => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path
      d={ICONS[name] ?? ''}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);
