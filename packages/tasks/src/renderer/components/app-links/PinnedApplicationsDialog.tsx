import React, { useEffect, useRef, useState } from 'react';
import type { LinkAppEntry } from '@ai-todo/contracts';
import { IconCheck, IconClose, IconSearch } from '@ai-todo/app-ui';
import { Mark, message } from './AppLinkUI';

export function PinnedApplicationsDialog({
  apps,
  onToggle,
  onClose,
  onManage,
}: {
  apps: LinkAppEntry[];
  onToggle: (app: LinkAppEntry) => Promise<void>;
  onClose: () => void;
  onManage: () => void;
}): React.ReactElement {
  const dialog = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const available = apps.filter(
    (app) => app.enabled && app.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
  );
  const toggle = async (app: LinkAppEntry): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await onToggle(app);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <dialog
      ref={dialog}
      className="al-editor-dialog app-pin-dialog"
      aria-labelledby="app-pin-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <header className="link-settings-dialog__header">
        <div>
          <h2 id="app-pin-title">固定应用</h2>
          <p>选择常用应用，显示在上方快捷入口。再次点击取消固定。</p>
        </div>
        <button
          type="button"
          className="al-icon-option"
          aria-label="关闭固定应用"
          disabled={busy}
          onClick={onClose}
        >
          <IconClose size={16} />
        </button>
      </header>
      <div className="app-pin-dialog__body">
        <label className="app-search">
          <IconSearch size={16} />
          <input
            autoFocus
            aria-label="搜索可固定的应用"
            placeholder="搜索应用"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <div className="app-pin-dialog__list">
          {available.map((app) => (
            <button
              type="button"
              className={`app-pin-dialog__row${app.pinned ? ' is-active' : ''}`}
              key={app.id}
              aria-pressed={app.pinned}
              aria-label={`${app.pinned ? '取消固定' : '固定'} ${app.name}`}
              disabled={busy}
              onClick={() => void toggle(app)}
            >
              <Mark value={app.icon} />
              <span>{app.name}</span>
              <span className="app-pin-dialog__check">
                {app.pinned ? <IconCheck size={16} /> : null}
              </span>
            </button>
          ))}
          {!available.length && (
            <p className="app-link-empty">
              {search ? '没有匹配的应用' : '还没有配置应用，请先在管理应用中添加。'}
            </p>
          )}
        </div>
        {error && (
          <p role="alert" className="al-error">
            {error}
          </p>
        )}
      </div>
      <footer className="app-pin-dialog__footer">
        <button type="button" className="al-button" disabled={busy} onClick={onManage}>
          管理应用
        </button>
        <button
          type="button"
          className="al-button al-button--primary"
          disabled={busy}
          onClick={onClose}
        >
          完成
        </button>
      </footer>
    </dialog>
  );
}
