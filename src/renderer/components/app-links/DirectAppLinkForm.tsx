import React, { useState } from 'react';
import {
  APPLICATION_ICON_CHOICES,
  directAppLinkScheme,
  recognizeAppLink,
} from '../../../shared/app-links';
import type { LinkDraft } from '../AddLinkDialog';
import { AppLinkIcon, message, useLinkApps } from './AppLinkUI';
import { InstalledApplicationPicker } from './InstalledApplicationPicker';

export function DirectAppLinkForm({
  onSave,
  busy,
  setBusy,
  setError,
  showingResult,
  setShowingResult,
}: {
  onSave: (draft: LinkDraft) => Promise<void>;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  setError: (error: string | null) => void;
  showingResult: boolean;
  setShowingResult: (show: boolean) => void;
}): React.ReactElement {
  const { apps, loading, error } = useLinkApps();
  const [address, setAddress] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [icon, setIcon] = useState<string>();
  const [picking, setPicking] = useState(false);
  const url = address.trim();
  const { app, template } = showingResult ? recognizeAppLink(url, apps) : {};
  let invalid = '';
  if (showingResult && !template) {
    try {
      directAppLinkScheme(url);
    } catch {
      invalid = /^https?:/i.test(url)
        ? '未匹配应用模板。普通网页地址可通过「网页链接」添加。'
        : '请输入有效的应用链接，例如 obsidian://open?vault=Notes';
    }
  }
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!url || busy || loading) return;
    if (!showingResult) {
      setShowingResult(true);
      return;
    }
    if (invalid) return;
    setBusy(true);
    setError(null);
    try {
      await onSave({
        url,
        title: title.trim(),
        description: description.trim(),
        directAppLink: { icon: template ? undefined : icon },
      });
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  };
  const displayIcon = (!template && icon) || app?.icon || 'application';
  return (
    <form className="app-link-manual" onSubmit={(event) => void save(event)}>
      <div className="app-link-manual__entry">
        <input
          aria-label="手工输入应用链接"
          placeholder="手工输入或粘贴应用链接"
          value={address}
          disabled={busy}
          onChange={(event) => {
            setAddress(event.target.value);
            setShowingResult(false);
            setError(null);
          }}
        />
        <button
          type="submit"
          className="file-dialog__primary"
          disabled={!url || !!invalid || busy || loading}
        >
          {showingResult && !invalid ? '保存' : '识别'}
        </button>
      </div>
      {showingResult &&
        (loading ? (
          <p role="status">正在识别应用…</p>
        ) : invalid ? (
          <p role="alert">{invalid}</p>
        ) : (
          <div className="app-link-manual__details">
            <p role="status">
              <AppLinkIcon value={displayIcon} size={16} />
              {app?.name ?? '未知应用'} · {template?.name ?? '未匹配功能模板'}
            </p>
            {error && <p>无法读取应用配置，可保存为直接链接。</p>}
            <input
              aria-label="显示名称"
              placeholder={template?.name ?? '显示名称（可选）'}
              value={title}
              disabled={busy}
              onChange={(event) => setTitle(event.target.value)}
            />
            <input
              aria-label="备注"
              placeholder="备注（可选）"
              value={description}
              disabled={busy}
              onChange={(event) => setDescription(event.target.value)}
            />
            {!template && (
              <div className="app-link-manual__icons">
                <select
                  aria-label="应用图标"
                  value={icon ?? ''}
                  disabled={busy}
                  onChange={(event) => setIcon(event.target.value || undefined)}
                >
                  <option value="">默认图标</option>
                  {APPLICATION_ICON_CHOICES.map((choice) => (
                    <option key={choice.id} value={choice.id}>
                      {choice.label}
                    </option>
                  ))}
                  {icon && !APPLICATION_ICON_CHOICES.some((choice) => choice.id === icon) && (
                    <option value={icon}>本机应用图标</option>
                  )}
                </select>
                <button
                  type="button"
                  className="al-button"
                  disabled={busy}
                  onClick={() => setPicking(true)}
                >
                  从本机应用选择
                </button>
              </div>
            )}
          </div>
        ))}
      {showingResult && (
        <button
          type="button"
          className="al-button app-link-manual__back"
          disabled={busy}
          onClick={() => {
            setShowingResult(false);
            setError(null);
          }}
        >
          返回应用列表
        </button>
      )}
      {picking && (
        <InstalledApplicationPicker
          onClose={() => setPicking(false)}
          onChoose={(selected) => {
            setIcon(selected.icon);
            setPicking(false);
          }}
        />
      )}
    </form>
  );
}
