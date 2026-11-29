import React, { useCallback, useEffect, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { IconBookPlaceholder } from './BookIcon';
import {
  ApplicationIcon,
  AssistantIcon,
  NotesIcon,
  MailIcon,
  CalendarAppIcon,
  ChatIcon,
  BrowserIcon,
  TerminalAppIcon,
} from './ApplicationCategoryIcons';
import {
  IconCode,
  IconDoc,
  IconDrawing,
  IconFolder,
  IconLink,
  IconPencil,
  IconSearch,
  IconPin,
  IconPresentation,
  IconSpreadsheet,
  IconComputer,
  IconPhone,
} from '@ai-todo/app-ui';
import { isLinkEmoji, isPngIcon, isStaticSvg, type LinkAppEntry } from '@ai-todo/contracts';
import { useDataVersion } from '@ai-todo/app-ui';
import './app-links.css';

const ICONS = {
  application: ApplicationIcon,
  assistant: AssistantIcon,
  notes: NotesIcon,
  mail: MailIcon,
  'calendar-app': CalendarAppIcon,
  chat: ChatIcon,
  browser: BrowserIcon,
  'terminal-app': TerminalAppIcon,
  doc: IconDoc,
  pencil: IconPencil,
  folder: IconFolder,
  search: IconSearch,
  link: IconLink,
  code: IconCode,
  drawing: IconDrawing,
  book: IconBookPlaceholder,
  presentation: IconPresentation,
  spreadsheet: IconSpreadsheet,
  computer: IconComputer,
  phone: IconPhone,
};
export function AppLinkIcon({
  value,
  size = 20,
}: {
  value: string;
  size?: number;
}): React.ReactElement {
  if (isLinkEmoji(value))
    return (
      <span aria-hidden="true" style={{ fontSize: size, lineHeight: 1 }}>
        {value}
      </span>
    );
  if (isPngIcon(value))
    return (
      <img
        src={value}
        width={size}
        height={size}
        alt=""
        className="app-link-native-icon"
        draggable={false}
      />
    );
  if (isStaticSvg(value))
    return (
      <span
        className="app-link-svg"
        style={{ width: size, height: size }}
        dangerouslySetInnerHTML={{
          __html: DOMPurify.sanitize(value, { USE_PROFILES: { svg: true, svgFilters: false } }),
        }}
      />
    );
  const Icon = ICONS[value as keyof typeof ICONS] ?? IconLink;
  return <Icon size={size} />;
}
export function Mark({
  value,
  large = false,
}: {
  value: string;
  large?: boolean;
}): React.ReactElement {
  return (
    <span className={`app-link-mark${large ? ' app-link-mark--large' : ''}`}>
      <AppLinkIcon value={value} size={isPngIcon(value) ? (large ? 40 : 28) : large ? 26 : 20} />
    </span>
  );
}
export function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
export function result<T>(response: { ok: boolean; data?: T; message?: string }): T {
  if (!response.ok) throw Error(response.message ?? '操作失败');
  return response.data as T;
}
export function useLinkApps(): {
  apps: LinkAppEntry[];
  loading: boolean;
  error: string;
  refresh: () => Promise<void>;
} {
  const [apps, setApps] = useState<LinkAppEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const version = useDataVersion(['content']);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    try {
      const apps = result(await window.todoList.appLink.list());
      if (request === generation.current) {
        setApps(apps);
        setError('');
      }
    } catch (cause) {
      if (request === generation.current) setError(message(cause));
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
    return () => {
      generation.current++;
    };
  }, [refresh, version]);
  return { apps, loading, error, refresh };
}
export function AppGrid({
  apps,
  onChoose,
  onPin,
}: {
  apps: LinkAppEntry[];
  onChoose: (app: LinkAppEntry) => void;
  onPin: (app: LinkAppEntry) => void;
}): React.ReactElement {
  return (
    <div
      className="app-icon-grid"
      onKeyDown={(event) => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
        const grid = event.currentTarget;
        const buttons = Array.from(
          grid.querySelectorAll<HTMLButtonElement>('.app-icon-grid__choose'),
        );
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (current < 0) return;
        const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
        const step =
          event.key === 'ArrowLeft'
            ? -1
            : event.key === 'ArrowRight'
              ? 1
              : event.key === 'ArrowUp'
                ? -columns
                : columns;
        event.preventDefault();
        buttons[Math.max(0, Math.min(buttons.length - 1, current + step))]?.focus();
      }}
    >
      {apps.map((app) => (
        <div className="app-icon-grid__item" key={app.id}>
          <button
            type="button"
            className="app-icon-grid__choose"
            onClick={() => onChoose(app)}
            title={app.name}
            aria-label={app.name}
          >
            <Mark value={app.icon} large />
            <span>{app.name}</span>
          </button>
          <button
            type="button"
            className={`app-icon-grid__pin${app.pinned ? ' is-pinned' : ''}`}
            title={app.pinned ? '取消固定应用' : '固定到上方快捷入口'}
            aria-label={`${app.pinned ? '取消固定' : '固定'} ${app.name}`}
            aria-pressed={app.pinned}
            onClick={() => onPin(app)}
          >
            <IconPin size={11} />
          </button>
        </div>
      ))}
    </div>
  );
}
