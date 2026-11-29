// Sidebar — the leftmost navigation rail. VSCode-style ~48px-wide icon
// column with view-switcher items (今日 / 非今日 / 全部) at the top and the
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
import { todayDateKey } from '../components/PlanGuideModal';
import { IconCalendar, IconSettings } from '../components/icons';
import './sidebar-navigation.css';

type Item = {
  kind: ListFilter['kind'];
  label: string;
  icon: string;
};

const ITEMS: readonly Item[] = [
  { kind: 'today', label: '今日', icon: 'today' },
  { kind: 'non-today', label: '非今日', icon: 'non-today' },
  { kind: 'all', label: '全部', icon: 'list' },
] as const;

export const Sidebar: React.FC<{
  listFilter: ListFilter;
  onSelectFilter: (f: ListFilter) => void;
  onOpenSettings: () => void;
}> = ({ listFilter, onSelectFilter, onOpenSettings }) => {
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
  const today = todayDateKey();
  const tracked = data.filter(t => t.kind !== 'group');
  const counts = {
    today: tracked.filter(t => t.plannedFor === today).length,
    'non-today': tracked.filter(t => t.plannedFor !== today).length,
    all: tracked.length,
  };
  return (
  <nav className="sidebar" aria-label="侧边导航">
    {ITEMS.map((it) => {
      const active = listFilter.kind === it.kind;
      return (
        <button
          key={it.kind}
          type="button"
          className={`sidebar__item${active ? ' is-active' : ''}`}
          title={it.label}
          aria-label={it.label}
          aria-current={active ? 'page' : undefined}
          onClick={() => onSelectFilter({ kind: it.kind } as ListFilter)}
        >
          {it.icon === 'today' ? <IconCalendar size={22} /> : <Glyph name={it.icon} />}
          <span className="sidebar__label">{it.label}</span>
          <span className="sidebar__count">{counts[it.kind as keyof typeof counts] ?? 0}</span>
        </button>
      );
    })}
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

// SVG glyph collection — 24×24 viewBox, stroke width 1.8, heavier than the
// generic 16px icon-btn set so the rail's icons read at a glance
// (matching VSCode Activity Bar visual weight). Semantic shapes:
// today = large check (今日要做), non-today = horizontal bar / minus
// (今日不动 / 暂缓 — neutral, unlike × which implies "删除/错误"),
// all = three horizontal lines (complete list) — three shapes the eye
// can tell apart instantly without hover prompts.
const ICONS: Record<string, string> = {
  list: 'M5 6.5H19 M5 12H19 M5 17.5H15',
  today: 'M5 12.5L10 17.5L19 7.5',
  'non-today': 'M7 12H17',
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
