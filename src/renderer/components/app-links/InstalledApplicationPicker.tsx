import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { ExtractedAppIcon } from '../../../shared/app-links';
import { IconCheck, IconClose, IconSearch } from '../icons';
import { Mark, message, result } from './AppLinkUI';

export function InstalledApplicationPicker({
  onChoose,
  onClose,
}: {
  onChoose: (icon: ExtractedAppIcon) => void;
  onClose: () => void;
}): React.ReactElement {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const iconRequests = useRef(new Map<string, Promise<ExtractedAppIcon | null>>());
  const [apps, setApps] = useState<Array<{ id: string; name: string }>>([]);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string>();
  const [icons, setIcons] = useState<Record<string, ExtractedAppIcon>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const loadIcon = useCallback((id: string) => {
    const cached = iconRequests.current.get(id);
    if (cached) return cached;
    const request = window.todoList.appLink
      .extractIcon({ source: 'installed', id })
      .then((response) => {
        const icon = result(response);
        if (icon) setIcons((current) => ({ ...current, [id]: icon }));
        return icon;
      })
      .catch((cause) => {
        iconRequests.current.delete(id);
        throw cause;
      });
    iconRequests.current.set(id, request);
    return request;
  }, []);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    let active = true;
    void window.todoList.appLink
      .listInstalledApplications()
      .then((response) => {
        if (active) setApps(result(response));
      })
      .catch((cause) => {
        if (active) setError(message(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [attempt]);
  useEffect(() => {
    const root = list.current;
    if (!root) return;
    const pending = new Set<Element>();
    const requested = new Set<Element>();
    let active = true;
    let inFlight = 0;
    const loadVisible = () => {
      while (active && inFlight < 3 && pending.size > 0) {
        const row = pending.values().next().value as HTMLButtonElement;
        pending.delete(row);
        requested.add(row);
        inFlight++;
        void loadIcon(row.dataset.appId!)
          .catch(() => undefined)
          .finally(() => {
            inFlight--;
            loadVisible();
          });
      }
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && !requested.has(entry.target)) pending.add(entry.target);
          else pending.delete(entry.target);
        }
        loadVisible();
      },
      { root },
    );
    root.querySelectorAll('[data-app-id]').forEach((row) => observer.observe(row));
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [apps, search, loadIcon]);
  const visible = apps.filter((app) =>
    app.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  );
  const choice = visible.find((app) => app.id === selected);
  const preview = choice ? icons[choice.id] : undefined;
  const select = async (id: string) => {
    setSelected(id);
    setError('');
    if (icons[id]) return;
    setBusy(true);
    try {
      await loadIcon(id);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <dialog
      ref={dialog}
      className="al-editor-dialog app-installed-dialog"
      aria-label="选择本机应用"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) onClose();
      }}
    >
      <header className="link-settings-dialog__header">
        <div>
          <h2>选择本机应用</h2>
          <p>从 Windows 已安装的应用中选取图标。</p>
        </div>
        <button
          type="button"
          className="icon-btn"
          aria-label="关闭应用列表"
          disabled={busy}
          onClick={onClose}
        >
          <IconClose size={18} />
        </button>
      </header>
      <div className="app-installed-search">
        <label className="app-search">
          <IconSearch size={16} />
          <input
            autoFocus
            aria-label="搜索已安装的应用"
            placeholder="搜索已安装的应用"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
      </div>
      <div ref={list} className="app-installed-list">
        {loading && (
          <p role="status" className="app-link-muted">
            正在读取系统应用列表…
          </p>
        )}
        {!loading && !error && visible.length === 0 && (
          <p className="app-link-muted">{search ? '没有匹配的应用' : '系统应用列表为空'}</p>
        )}
        {visible.map((app) => (
          <button
            type="button"
            key={app.id}
            data-app-id={app.id}
            className="app-installed-row"
            aria-pressed={app.id === selected}
            disabled={busy}
            onClick={() => void select(app.id)}
          >
            <Mark value={icons[app.id]?.icon ?? 'application'} />
            <span>{app.name}</span>
            {app.id === selected && <IconCheck size={16} />}
          </button>
        ))}
        {error && (
          <p role="alert" className="al-error">
            {error}
          </p>
        )}
        {error && apps.length === 0 && (
          <button
            type="button"
            className="al-button"
            onClick={() => {
              setError('');
              setLoading(true);
              setAttempt(attempt + 1);
            }}
          >
            重新读取
          </button>
        )}
      </div>
      <footer className="al-editor-dialog__footer">
        <span className="app-link-muted">{choice ? '已选 ' + choice.name : '选择一个应用'}</span>
        <div className="al-actions">
          <button type="button" className="al-button" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="al-button al-button--primary"
            disabled={!choice || !preview || busy}
            onClick={() => {
              if (preview) onChoose(preview);
            }}
          >
            {busy ? '正在读取图标…' : '使用此图标'}
          </button>
        </div>
      </footer>
    </dialog>
  );
}
