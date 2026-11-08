import React, { useEffect, useRef, useState } from 'react';
import type { TodoLink } from '../../../shared/todo-types';
import { AppLinkIcon, message, result } from './AppLinkUI';
import { IconClose, IconCopy, IconExternal, IconMore, IconPencil, IconTrash } from '../icons';
import { AppConnectionForm } from './AppConnectionForm';

export function AppInstanceRow({
  link,
  onChanged,
}: {
  link: TodoLink;
  onChanged: () => Promise<void>;
}): React.ReactElement {
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const snapshot = link.appLink!;
  const run = async (action: () => Promise<unknown>): Promise<void> => {
    setError('');
    setMenu(false);
    try {
      await action();
    } catch (cause) {
      setError(message(cause));
    }
  };
  const open = (): void => {
    void run(async () => result(await window.todoList.link.openApp(link.id)));
  };
  return (
    <li
      className="links-view__item app-instance"
      title={`${snapshot.app.name} · ${snapshot.template.name} · v${snapshot.template.version}\n${link.url}`}
    >
      <div className="links-view__main">
        <span className="app-instance__icon">
          <AppLinkIcon value={snapshot.app.icon} size={17} />
        </span>
        <button type="button" className="links-view__url" onClick={open}>
          {link.title || snapshot.template.name}
        </button>
        <div className="al-menu-anchor">
          <button
            type="button"
            className="links-view__local-action"
            aria-label={`连接操作 ${link.title}`}
            aria-expanded={menu}
            aria-haspopup="menu"
            onClick={() => setMenu(!menu)}
          >
            <IconMore size={15} />
          </button>
          {menu && (
            <>
              <button
                type="button"
                className="al-menu-dismiss"
                aria-label="关闭连接菜单"
                onClick={() => setMenu(false)}
              />
              <div
                className="al-dropdown al-dropdown--right"
                role="menu"
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.stopPropagation();
                    setMenu(false);
                  }
                }}
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenu(false);
                    setEditing(true);
                  }}
                >
                  <IconPencil size={15} />
                  编辑参数
                </button>
                <button type="button" role="menuitem" onClick={open}>
                  <IconExternal size={15} />
                  打开应用
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() =>
                    void run(async () => {
                      await navigator.clipboard.writeText(link.url);
                      setCopied(true);
                    })
                  }
                >
                  <IconCopy size={15} />
                  复制链接
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() =>
                    void run(async () => {
                      result(await window.todoList.link.remove(link.id));
                      await onChanged();
                    })
                  }
                >
                  <IconTrash size={15} />
                  移除连接
                </button>
              </div>
            </>
          )}
        </div>
      </div>
      {link.description && <p className="links-view__desc">{link.description}</p>}
      {error && (
        <span className="al-error" role="alert">
          {error}
        </span>
      )}
      {copied && (
        <span role="status" className="app-link-muted">
          链接已复制
        </span>
      )}
      {editing && (
        <EditInstance
          link={link}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            await onChanged();
            setEditing(false);
          }}
        />
      )}
    </li>
  );
}
function EditInstance({
  link,
  onClose,
  onSaved,
}: {
  link: TodoLink;
  onClose: () => void;
  onSaved: () => Promise<void>;
}): React.ReactElement {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="file-dialog link-choice-dialog link-choice-dialog--app"
      aria-label="编辑应用链接"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <header className="file-dialog__header">
        <div>
          <h2>编辑应用链接</h2>
          <p>保留创建时的模板与参数</p>
        </div>
        <button
          type="button"
          className="file-dialog__close"
          aria-label="关闭连接编辑"
          disabled={busy}
          onClick={onClose}
        >
          <IconClose size={17} />
        </button>
      </header>
      <AppConnectionForm
        snapshot={link.appLink!}
        initialTitle={link.title ?? ''}
        initialDescription={link.description ?? ''}
        busy={busy}
        setBusy={setBusy}
        setError={setError}
        onSave={async (draft) => {
          result(
            await window.todoList.link.update({
              id: link.id,
              title: draft.title,
              description: draft.description,
              parameters: draft.appLink.parameters,
              appLink: draft.replaceTemplate ? draft.appLink : undefined,
            }),
          );
          await onSaved();
        }}
      />
      {error && (
        <div className="app-link-feedback is-error" role="alert">
          {error}
        </div>
      )}
    </dialog>
  );
}
