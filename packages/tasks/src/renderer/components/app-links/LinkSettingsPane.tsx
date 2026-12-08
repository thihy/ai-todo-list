import React, { useEffect, useRef, useState } from 'react';
import {
  APP_LINK_PRESETS,
  APPLICATION_ICON_CHOICES,
  isLinkEmoji,
  renderAppLink,
  validateApplication,
  validateAppScheme,
  type LinkApplication,
  type LinkAppEntry,
  type LinkDiscovery,
  type LinkTemplate,
  type LinkParameter,
} from '@ai-todo/contracts';
import { LinkParameterConstraints, LinkParameterInput } from './LinkParameterFields';
import { AppLinkIcon, Mark, message, result, useLinkApps } from './AppLinkUI';
import { InstalledApplicationPicker } from './InstalledApplicationPicker';
import {
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconClose,
  IconDoc,
  IconExternal,
  IconImport,
  IconPencil,
  IconPlus,
  IconSearch,
  IconTrash,
} from '@ai-todo/app-ui';

function applicationConfig(app: LinkApplication): LinkApplication {
  return {
    id: app.id,
    name: app.name,
    icon: app.icon,
    scheme: app.scheme,
    enabled: app.enabled,
    source: app.source,
    templates: app.templates,
  };
}
const makeApp = (): LinkApplication => ({
  id: crypto.randomUUID(),
  name: '',
  icon: 'application',
  scheme: '',
  enabled: true,
  source: '手工配置',
  templates: [],
});
const makeTemplate = (scheme: string): LinkTemplate => ({
  id: crypto.randomUUID(),
  name: '',
  icon: 'doc',
  description: '',
  content: scheme + '://open',
  parameters: [],
  enabled: true,
  version: 1,
});

export function LinkSettingsDialog({
  onClose,
  initialDiscovery = false,
  selectedId = '',
}: {
  onClose: () => void;
  initialDiscovery?: boolean;
  selectedId?: string;
}): React.ReactElement {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="link-settings-dialog"
      aria-label="管理应用链接"
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="link-settings-dialog__header">
        <h2>应用链接</h2>
        <button type="button" className="icon-btn" aria-label="关闭应用管理" onClick={onClose}>
          <IconClose size={18} />
        </button>
      </header>
      <LinkSettingsPane initialDiscovery={initialDiscovery} initialSelectedId={selectedId} />
    </dialog>
  );
}

export function LinkSettingsPane({
  initialDiscovery = false,
  initialSelectedId = '',
}: { initialDiscovery?: boolean; initialSelectedId?: string } = {}): React.ReactElement {
  const { apps, loading, error, refresh } = useLinkApps();
  const [selectedId, setSelectedId] = useState(initialSelectedId);
  const selected = apps.find((item) => item.id === selectedId) ?? apps[0];
  const [menu, setMenu] = useState(false);
  const [editor, setEditor] = useState<{
    app: LinkApplication;
    templateId?: string;
    isNew?: boolean;
  } | null>(null);
  const [preset, setPreset] = useState(false);
  const [discovery, setDiscovery] = useState<LinkDiscovery | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [busy, setBusy] = useState(false);
  const operationLock = useRef(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean } | null>(null);
  const run = async (action: () => Promise<void>, success?: string): Promise<void> => {
    if (operationLock.current) return;
    operationLock.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      await action();
      await refresh();
      if (success) setFeedback({ text: success });
    } catch (cause) {
      setFeedback({ text: message(cause), error: true });
    } finally {
      operationLock.current = false;
      setBusy(false);
    }
  };
  const scan = async (): Promise<void> => {
    setDiscovering(true);
    setDiscovery(null);
    setFeedback(null);
    try {
      setDiscovery(result(await window.todoList.appLink.discover()));
    } catch (cause) {
      setFeedback({ text: '扫描未完成：' + message(cause) + '。可重试或手动创建。', error: true });
    } finally {
      setDiscovering(false);
    }
  };
  useEffect(() => {
    if (initialDiscovery) void scan();
  }, []);
  const save = async (app: LinkApplication): Promise<void> => {
    const saved = result(await window.todoList.appLink.save(app));
    setSelectedId(saved.id);
    await refresh();
    setFeedback({ text: '设置已保存' });
  };
  const removeTemplate = (template: LinkTemplate): void => {
    if (!selected || !window.confirm(`删除模板「${template.name}」？已有链接仍保留。`)) return;
    void run(async () => {
      await save({
        ...applicationConfig(selected),
        templates: selected.templates.filter((item) => item.id !== template.id),
      });
    }, '模板已删除，已有链接仍保留');
  };
  return (
    <section className="link-settings" aria-label="链接设置">
      <header className="link-settings__toolbar">
        <div>
          <h2>链接</h2>
          <p>管理应用、链接模板和自动发现结果；任务连接保存在各自任务下。</p>
        </div>
        <div className="al-actions">
          <button
            type="button"
            className="al-button"
            disabled={discovering || busy}
            onClick={() => void scan()}
          >
            <IconSearch size={16} />
            {discovering ? '扫描中…' : '自动发现'}
          </button>
        </div>
      </header>
      {error && (
        <div className="app-link-feedback is-error" role="alert">
          {error}
          <button type="button" onClick={() => void refresh()}>
            重试
          </button>
        </div>
      )}
      {discovering && <div className="app-links-skeleton" aria-label="正在扫描本机协议" />}
      {discovery && (
        <section className="link-discovery">
          <div className="al-section-title">
            <div>
              <h3>自动发现 · 本机协议候选</h3>
              <p>{discovery.message}</p>
            </div>
            <button
              type="button"
              className="icon-btn"
              aria-label="收起发现结果"
              onClick={() => setDiscovery(null)}
            >
              <IconClose size={16} />
            </button>
          </div>
          <div className="link-discovery__list">
            {discovery.candidates.map((candidate) => (
              <div key={candidate.scheme} className="link-discovery__row">
                <Mark
                  value={
                    APP_LINK_PRESETS.find((item) => item.id === candidate.presetId)?.icon ?? 'link'
                  }
                />
                <div>
                  <strong>{candidate.name}</strong>
                  <small>
                    {candidate.scheme}:// ·{' '}
                    {candidate.configuredId
                      ? '已有应用配置'
                      : candidate.presetId
                        ? '有本地应用模板'
                        : '仅发现协议，需配置链接模板'}
                  </small>
                </div>
                <button
                  type="button"
                  className="al-button"
                  onClick={() => {
                    if (candidate.configuredId) {
                      setSelectedId(candidate.configuredId);
                      setDiscovery(null);
                      return;
                    }
                    const known = APP_LINK_PRESETS.find((item) => item.id === candidate.presetId);
                    setEditor({
                      app: known
                        ? { ...structuredClone(known), id: crypto.randomUUID() }
                        : {
                            ...makeApp(),
                            name: candidate.name,
                            scheme: candidate.scheme,
                            source: '本机协议发现',
                          },
                      isNew: true,
                    });
                  }}
                >
                  {candidate.configuredId
                    ? '查看已有'
                    : candidate.presetId
                      ? '预览模板'
                      : '配置应用'}
                </button>
              </div>
            ))}
          </div>
          <p className="app-link-muted">
            发现协议只代表本机存在处理程序；未知链接格式需要手动配置或导入。
          </p>
        </section>
      )}
      <div className="link-settings__workspace">
        <aside className="link-settings__apps">
          <div className="link-settings__apps-heading">
            <h3>应用</h3>
            <div className="al-menu-anchor">
              <button
                type="button"
                className="al-button al-button--primary"
                aria-haspopup="menu"
                aria-expanded={menu}
                onClick={() => setMenu(!menu)}
              >
                <IconPlus size={16} />
                新增应用
                <IconChevronDown size={16} />
              </button>
              {menu && (
                <>
                  <button
                    type="button"
                    className="al-menu-dismiss"
                    aria-label="关闭新增菜单"
                    onClick={() => setMenu(false)}
                  />
                  <div role="menu" className="al-dropdown">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenu(false);
                        setPreset(true);
                      }}
                    >
                      从模板创建
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenu(false);
                        setEditor({ app: makeApp(), isNew: true });
                      }}
                    >
                      手动创建
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
          <div className="link-settings__app-list">
            {loading ? (
              <div className="app-links-skeleton" />
            ) : (
              apps.map((app) => (
                <button
                  type="button"
                  key={app.id}
                  className={`link-settings__app${app.id === selected?.id ? ' is-active' : ''}`}
                  onClick={() => setSelectedId(app.id)}
                >
                  <Mark value={app.icon} />
                  <span>
                    <strong>{app.name}</strong>
                    <small>
                      {app.templates.length} 个模板 · {app.enabled ? '启用' : '停用'}
                    </small>
                  </span>
                  <IconChevronRight size={16} />
                </button>
              ))
            )}
            {!loading && !apps.length && <p className="app-link-empty">尚未添加应用</p>}
          </div>
          <button
            type="button"
            className="al-button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const imported = result(await window.todoList.appLink.import());
                if (imported?.[0]) setSelectedId(imported[0].id);
              }, '导入操作已完成')
            }
          >
            <IconImport size={16} />
            从本地文件导入
          </button>
        </aside>
        <div className="link-settings__detail">
          {selected ? (
            <>
              <LinkDetailsForm key={JSON.stringify([selected.id, selected.name, selected.templates[0]?.content])}
                application={applicationConfig(selected)} busy={busy}
                onSave={app => void run(async () => { await save(app); })} />
              <details className="link-settings__advanced">
              <summary>管理应用与模板</summary>
              <div className="link-settings__identity">
                <Mark value={selected.icon} large />
                <div>
                  <h2>{selected.name}</h2>
                  <small>协议：{selected.scheme}://</small>
                </div>
                <button
                  type="button"
                  className={`al-chip${selected.enabled ? ' is-active' : ''}`}
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await save({ ...applicationConfig(selected), enabled: !selected.enabled });
                    })
                  }
                >
                  {selected.enabled ? '已启用' : '已停用'}
                </button>
                <div className="al-actions">
                  <button
                    type="button"
                    className="al-button"
                    onClick={() => setEditor({ app: applicationConfig(selected) })}
                  >
                    <IconPencil size={15} />
                    编辑应用
                  </button>
                  <button
                    type="button"
                    className="al-button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        result(await window.todoList.appLink.export(selected.id));
                      })
                    }
                  >
                    <IconExternal size={15} />
                    导出配置
                  </button>
                </div>
              </div>
              <p className="app-link-muted link-settings__source">来源：{selected.source}</p>
              <div className="al-section-title">
                <h3>
                  链接模板 <span>· {selected.templates.length}</span>
                </h3>
                <button
                  type="button"
                  className="al-button al-button--primary"
                  onClick={() => {
                    const template = makeTemplate(selected.scheme);
                    setEditor({
                      app: {
                        ...applicationConfig(selected),
                        templates: [...selected.templates, template],
                      },
                      templateId: template.id,
                    });
                  }}
                >
                  <IconPlus size={16} />
                  新增模板
                </button>
              </div>
              <div className="link-settings__templates">
                {selected.templates.map((template) => (
                  <div className="link-settings__template" key={template.id}>
                    <Mark value={template.icon} />
                    <div className="link-settings__template-name">
                      <strong>{template.name}</strong>
                      <small>
                        参数：
                        {template.parameters.map((param) => param.label).join('、') || '无需参数'} ·
                        v{template.version}
                      </small>
                    </div>
                    <button
                      type="button"
                      className={`al-chip${template.enabled ? ' is-active' : ''}`}
                      disabled={busy}
                      aria-label={`${template.enabled ? '停用' : '启用'}模板 ${template.name}`}
                      onClick={() =>
                        void run(async () => {
                          await save({
                            ...applicationConfig(selected),
                            templates: selected.templates.map((item) =>
                              item.id === template.id ? { ...item, enabled: !item.enabled } : item,
                            ),
                          });
                        })
                      }
                    >
                      {template.enabled ? '启用' : '停用'}
                    </button>
                    <div className="al-actions al-actions--icons">
                      <button
                        type="button"
                        className="icon-btn"
                        title="编辑模板"
                        aria-label={`编辑模板 ${template.name}`}
                        onClick={() =>
                          setEditor({ app: applicationConfig(selected), templateId: template.id })
                        }
                      >
                        <IconPencil size={16} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title="复制模板"
                        aria-label={`复制模板 ${template.name}`}
                        onClick={() => {
                          const copy = {
                            ...structuredClone(template),
                            id: crypto.randomUUID(),
                            name: template.name + '（副本）',
                            version: 1,
                          };
                          setEditor({
                            app: {
                              ...applicationConfig(selected),
                              templates: [...selected.templates, copy],
                            },
                            templateId: copy.id,
                          });
                        }}
                      >
                        <IconDoc size={16} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title="测试模板"
                        aria-label={`测试模板 ${template.name}`}
                        onClick={() =>
                          setEditor({ app: applicationConfig(selected), templateId: template.id })
                        }
                      >
                        <IconExternal size={16} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title="删除模板"
                        aria-label={`删除模板 ${template.name}`}
                        disabled={busy}
                        onClick={() => removeTemplate(template)}
                      >
                        <IconTrash size={16} />
                      </button>
                    </div>
                  </div>
                ))}
                {!selected.templates.length && (
                  <div className="app-connection__empty">
                    <strong>为应用添加第一个链接模板</strong>
                    <p>定义链接内容和参数后，就能在任务中添加应用链接。</p>
                  </div>
                )}
              </div>
              <div className="app-link-feedback">
                停用阻止新建连接；删除应用或模板不会移除任务中已保存的连接。
              </div>
              </details>
            </>
          ) : (
            !loading && (
              <div className="app-connection__empty">
                <Mark value="link" large />
                <h2>把常用应用链接到任务</h2>
                <p>从应用模板开始，或手动定义自己的 DeepLink。</p>
                <button
                  type="button"
                  className="al-button al-button--primary"
                  onClick={() => setPreset(true)}
                >
                  <IconPlus size={16} />
                  从模板创建
                </button>
              </div>
            )
          )}
        </div>
      </div>
      <footer className="link-settings__footer">
        <div className="link-settings__footer-status">
          <span role={feedback?.error ? 'alert' : 'status'}>{feedback?.text ?? '配置保存在本机 · 支持离线导入 / 导出'}</span>
          {feedback && <button type="button" className="icon-btn" onClick={() => setFeedback(null)} aria-label="关闭提示">
            <IconClose size={14} />
          </button>}
        </div>
        {selected && (
          <button
            type="button"
            className="al-text-danger"
            disabled={busy}
            onClick={() => {
              if (window.confirm(`删除应用「${selected.name}」及其模板？任务中已有连接仍保留。`))
                void run(async () => {
                  result(await window.todoList.appLink.remove(selected.id));
                }, '应用已删除');
            }}
          >
            删除应用
          </button>
        )}
      </footer>
      {editor && (
        <ApplicationEditor
          app={editor.app}
          templateId={editor.templateId}
          isNew={editor.isNew}
          onClose={() => setEditor(null)}
          onSave={async (app) => {
            await save(app);
            setEditor(null);
          }}
          existing={apps}
        />
      )}
      {preset && (
        <PresetDialog
          existing={apps}
          onClose={() => setPreset(false)}
          onChoose={(app) => {
            setPreset(false);
            setEditor({ app, isNew: true });
          }}
        />
      )}
    </section>
  );
}

function LinkDetailsForm({ application, busy, onSave }: {
  application: LinkApplication;
  busy: boolean;
  onSave: (application: LinkApplication) => void;
}) {
  const template = application.templates[0];
  const [draftName, setDraftName] = useState<string>();
  const [draftContent, setDraftContent] = useState<string>();
  const name = draftName ?? application.name;
  const content = draftContent ?? template?.content ?? '';
  const dirty = name !== application.name || content !== (template?.content ?? '');

  return <form className="link-settings__summary-form" onSubmit={event => {
    event.preventDefault();
    const templates = template
      ? application.templates.map(item => item.id === template.id ? { ...item, content } : item)
      : application.templates;
    onSave({ ...application, name, templates });
  }}>
    <h3>应用详情</h3>
    <label>应用名称
      <input className="al-input" value={name} required maxLength={100}
        onChange={event => setDraftName(event.target.value)} disabled={busy} />
    </label>
    {template && <label>链接模板
      <input className="al-input" value={content} required maxLength={8192}
        onChange={event => setDraftContent(event.target.value)} disabled={busy} />
      {template.parameters.length > 0 && <small>参数：{template.parameters.map(parameter => parameter.label).join('、')}</small>}
    </label>}
    <div className="al-actions">
      <button type="button" className="al-button" disabled={busy || !dirty}
        onClick={() => { setDraftName(undefined); setDraftContent(undefined); }}>取消</button>
      <button type="submit" className="al-button al-button--primary" disabled={busy || !dirty}>保存</button>
    </div>
  </form>;
}

function IconPicker({
  value,
  onChange,
  onChooseInstalled,
  onBusyChange,
  purpose = 'application',
}: {
  value: string;
  onChange: (value: string) => void;
  onChooseInstalled?: () => void;
  onBusyChange?: (busy: boolean) => void;
  purpose?: 'application' | 'template';
}): React.ReactElement {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState('');
  const [emoji, setEmoji] = useState(() => (isLinkEmoji(value) ? value : ''));
  const extract = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    onBusyChange?.(true);
    setError('');
    try {
      const response = await window.todoList.appLink.extractIcon({ source: 'file' });
      if (!response.ok && response.code === 'unknown_channel')
        throw Error('应用后台尚未更新，请重启应用后再提取图标。');
      const selected = result(response);
      if (selected) {
        onChange(selected.icon);
        setSource(`已使用 ${selected.name} 的图标`);
      }
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  };
  return (
    <div
      className={`al-icon-picker${purpose === 'application' ? ' al-icon-picker--application' : ''}`}
    >
      <span>{purpose === 'application' ? '应用图标' : '图标'}</span>
      <div>
        {(purpose === 'application'
          ? APPLICATION_ICON_CHOICES
          : [
              { id: 'doc', label: '文档' },
              { id: 'presentation', label: '演示文稿' },
              { id: 'spreadsheet', label: '表格' },
              { id: 'folder', label: '文件夹' },
              { id: 'computer', label: '电脑' },
              { id: 'phone', label: '手机' },
              { id: 'calendar-app', label: '日历' },
              { id: 'mail', label: '邮件' },
              { id: 'book', label: '笔记' },
              { id: 'search', label: '搜索' },
              { id: 'link', label: '链接' },
            ]
        ).map(({ id: icon, label }) => (
          <button
            type="button"
            className={`al-icon-option${value === icon ? ' is-active' : ''}`}
            key={icon}
            title={label}
            aria-label={`选择图标 ${label}`}
            aria-pressed={value === icon}
            disabled={busy}
            onClick={() => onChange(icon)}
          >
            <AppLinkIcon value={icon} />
            <span className="al-icon-option__label">{label}</span>
          </button>
        ))}
        <label className="al-button">
          导入 SVG
          <input
            type="file"
            accept=".svg,image/svg+xml"
            hidden
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              if (file.size > 24000) {
                setError('SVG 最大支持 24 KB');
                return;
              }
              void file.text().then((svg) => {
                try {
                  validateApplication({
                    ...makeApp(),
                    name: '图标校验',
                    scheme: 'icon-test',
                    icon: svg,
                  });
                  onChange(svg);
                  setError('');
                } catch {
                  setError('请选择不含脚本、外链或样式的静态 SVG');
                }
              });
            }}
          />
        </label>
      </div>
      <div className="al-icon-picker__actions">
        <label className="al-field">
          Emoji
          <input
            value={emoji}
            maxLength={32}
            placeholder="例如 📊"
            disabled={busy}
            onChange={(event) => setEmoji(event.target.value)}
          />
        </label>
        <button
          type="button"
          className="al-button"
          disabled={busy || !isLinkEmoji(emoji.trim())}
          onClick={() => onChange(emoji.trim())}
        >
          使用 Emoji
        </button>
      </div>
      <div className="al-icon-picker__actions">
        {onChooseInstalled && (
          <button type="button" className="al-button" disabled={busy} onClick={onChooseInstalled}>
            从本机应用选择
          </button>
        )}
        <button type="button" className="al-button" disabled={busy} onClick={() => void extract()}>
          选择程序文件提取
        </button>
      </div>
      {(busy || source) && (
        <p className="app-link-muted" role="status">
          {busy ? '正在提取图标…' : source}
        </p>
      )}
      {value.startsWith('<svg') && <Mark value={value} />}
      {error && (
        <p role="alert" className="al-error">
          {error}
        </p>
      )}
    </div>
  );
}

function ApplicationEditor({
  app: initial,
  templateId,
  isNew,
  onClose,
  onSave,
  existing,
}: {
  app: LinkApplication;
  templateId?: string;
  isNew?: boolean;
  onClose: () => void;
  onSave: (app: LinkApplication) => Promise<void>;
  existing: LinkAppEntry[];
}): React.ReactElement {
  const dialog = useRef<HTMLDialogElement>(null);
  const [app, setApp] = useState(() => structuredClone(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tested, setTested] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [showIcons, setShowIcons] = useState(false);
  const [showInstalled, setShowInstalled] = useState(false);
  const [fieldError, setFieldError] = useState<'name' | 'scheme'>();
  const nameInput = useRef<HTMLInputElement>(null);
  const schemeInput = useRef<HTMLInputElement>(null);
  const iconArea = useRef<HTMLDivElement>(null);
  const iconTrigger = useRef<HTMLButtonElement>(null);
  const [sample, setSample] = useState<Record<string, string>>({});
  const lock = useRef(false);
  const template = app.templates.find((item) => item.id === templateId);
  const templateOrigin = initial.templates
    .find((item) => item.id === templateId)
    ?.content.match(/^https:\/\/[^/?#]+/i)?.[0];
  const templatePrefix = app.scheme + '://';
  useEffect(() => {
    if (!showIcons || showInstalled || extracting) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !iconArea.current?.contains(event.target))
        setShowIcons(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [showIcons, showInstalled, extracting]);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const patchTemplate = (patch: Partial<LinkTemplate>): void =>
    setApp((old) => ({
      ...old,
      templates: old.templates.map((item) =>
        item.id === templateId ? { ...item, ...patch } : item,
      ),
    }));
  let preview = '';
  let previewError = '';
  if (template) {
    try {
      preview = renderAppLink(template, app.scheme, sample);
    } catch (cause) {
      previewError = message(cause);
    }
  }
  const save = async (): Promise<void> => {
    if (lock.current || extracting) return;
    if (!template && !app.name.trim()) {
      setFieldError('name');
      nameInput.current?.focus();
      return;
    }
    if (!template) {
      try {
        validateAppScheme(app.scheme);
      } catch {
        setFieldError('scheme');
        schemeInput.current?.focus();
        return;
      }
    }
    if (template && templateOrigin && template.content !== templateOrigin &&
      !['/', '?', '#'].some((separator) => template.content.startsWith(templateOrigin + separator))) {
      setError('请保留此模板的 HTTPS 入口 ' + templateOrigin);
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await onSave(validateApplication(app));
    } catch (cause) {
      setError(message(cause));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const close = (): void => {
    if (
      !busy &&
      !extracting &&
      (JSON.stringify(app) === JSON.stringify(initial) || window.confirm('放弃尚未保存的修改？'))
    )
      onClose();
  };
  return (
    <dialog
      ref={dialog}
      className={`al-editor-dialog${template ? ' al-editor-dialog--template' : ' al-application-editor'}`}
      aria-label={template ? '编辑链接模板' : isNew ? '创建应用' : '编辑应用'}
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault();
        if (showIcons && !extracting) {
          setShowIcons(false);
          iconTrigger.current?.focus();
          return;
        }
        close();
      }}
    >
      <header className="link-settings-dialog__header">
        <div>
          <h2>
            {template
              ? '编辑链接模板 · ' + (template.name || '新模板')
              : isNew
                ? '创建应用'
                : '编辑应用'}
          </h2>
          <p>
            {template
              ? '参数名称与占位符保持一致，保存前可以本地预览。'
              : '应用名称与图标独立于模板，修改不丢失链接配置。'}
          </p>
        </div>
        <button
          type="button"
          className="icon-btn"
          aria-label="关闭编辑"
          disabled={busy}
          onClick={close}
        >
          <IconClose size={18} />
        </button>
      </header>
      <div className="al-editor-dialog__body">
        {!template ? (
          <>
            <div className="al-application-identity">
              <div className="al-application-icon-area" ref={iconArea}>
                <button
                  ref={iconTrigger}
                  type="button"
                  className="al-application-icon-trigger"
                  aria-expanded={showIcons}
                  disabled={extracting}
                  onClick={() => setShowIcons(!showIcons)}
                >
                  <Mark value={app.icon} large />
                  <span>
                    更换图标 <IconChevronDown size={12} />
                  </span>
                </button>
                {showIcons && (
                  <div
                    className="al-application-icon-popover"
                    role="group"
                    aria-label="更换应用图标"
                  >
                    <div className="al-application-icon-heading">
                      <strong>更换应用图标</strong>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="关闭图标选项"
                        disabled={extracting}
                        onClick={() => {
                          setShowIcons(false);
                          iconTrigger.current?.focus();
                        }}
                      >
                        <IconClose size={15} />
                      </button>
                    </div>
                    <IconPicker
                      value={app.icon}
                      onChooseInstalled={() => setShowInstalled(true)}
                      onBusyChange={setExtracting}
                      onChange={(icon) => {
                        setApp((old) => ({ ...old, icon }));
                        setShowIcons(false);
                        iconTrigger.current?.focus();
                      }}
                    />
                  </div>
                )}
              </div>
              <label className="al-field">
                应用名称 *
                <input
                  ref={nameInput}
                  autoFocus
                  aria-invalid={fieldError === 'name'}
                  value={app.name}
                  onChange={(event) => {
                    setApp({ ...app, name: event.target.value });
                    if (fieldError === 'name') setFieldError(undefined);
                  }}
                />
                {fieldError === 'name' && (
                  <span role="alert" className="al-error">
                    请填写应用名称
                  </span>
                )}
              </label>
            </div>
            <label className="al-field">
              协议标识 *
              <span className="al-application-protocol">
                <input
                  ref={schemeInput}
                  aria-invalid={fieldError === 'scheme'}
                  placeholder="例如 obsidian，不包含 ://"
                  value={app.scheme}
                  onChange={(event) => {
                    setApp({ ...app, scheme: event.target.value.trim().toLowerCase() });
                    if (fieldError === 'scheme') setFieldError(undefined);
                  }}
                />
                <span aria-hidden="true">://</span>
              </span>
              {fieldError === 'scheme' && (
                <span role="alert" className="al-error">
                  请输入有效的协议标识，例如 obsidian
                </span>
              )}
            </label>
            <p className="app-link-muted">用于识别本机应用，链接地址在模板中配置。</p>
            <label className="al-checkbox al-application-enabled">
              <span>
                启用应用<small>可在添加链接时选择此应用</small>
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={app.enabled}
                onChange={(event) => setApp({ ...app, enabled: event.target.checked })}
              />
            </label>
            {isNew && existing.some((item) => item.scheme === app.scheme) && (
              <div className="app-link-feedback">已有相同协议的应用，本次将另存一份配置。</div>
            )}
            {!!app.templates.length && (
              <>
                <details className="al-application-templates">
                  <summary>
                    <span>链接模板 · {app.templates.length} 个</span>
                    <span>查看</span>
                  </summary>
                  {app.templates.map((item) => (
                    <div className="al-definition-preview" key={item.id}>
                      <strong>{item.name}</strong>
                      <code>{item.content}</code>
                      <small>
                        {item.parameters
                          .map(
                            (param) =>
                              `${param.label} (${param.key})${param.required ? ' · 必填' : ''}`,
                          )
                          .join('；')}
                      </small>
                    </div>
                  ))}
                </details>
              </>
            )}
            <p className="app-link-muted">来源：{app.source}</p>
          </>
        ) : (
          <>
            <div className="al-editor-title">
              <details className="al-template-icon-menu">
                <summary aria-label="更换模板图标">
                  <Mark value={template.icon} />
                  <IconChevronDown size={12} />
                </summary>
                <IconPicker
                  value={template.icon}
                  purpose="template"
                  onBusyChange={setExtracting}
                  onChange={(icon) => patchTemplate({ icon })}
                />
              </details>
              <label className="al-field">
                模板名称 *
                <input
                  autoFocus
                  value={template.name}
                  onChange={(event) => patchTemplate({ name: event.target.value })}
                />
              </label>
              <label className="al-checkbox">
                <input
                  type="checkbox"
                  checked={template.enabled}
                  onChange={(event) => patchTemplate({ enabled: event.target.checked })}
                />
                启用
              </label>
            </div>
            <label className="al-field">
              用途说明
              <input
                value={template.description}
                onChange={(event) => patchTemplate({ description: event.target.value })}
              />
            </label>
            <label className="al-field">
              {templateOrigin ? '模板地址 *' : '模板内容 *'}
              <span className={`al-template-address${templateOrigin ? ' al-template-address--https' : ''}`}>
                <code title={templatePrefix} aria-label={`应用协议 ${templatePrefix}`}>{templatePrefix}</code>
                <input
                  className="al-monospace"
                  placeholder="open?id={documentId}"
                  value={
                    !templateOrigin && template.content.startsWith(templatePrefix)
                      ? template.content.slice(templatePrefix.length)
                      : template.content
                  }
                  onChange={(event) => {
                    const suffix = event.target.value;
                    patchTemplate({
                      content: templateOrigin ? suffix : templatePrefix + suffix,
                    });
                  }}
                />
              </span>
            </label>
            <p className="app-link-muted">
              使用 {'{参数键}'}{' '}
              插入参数值。参数键以字母开头，只能包含字母、数字、下划线，且不能重复。
            </p>
            <div className="al-section-title">
              <h3>输入参数</h3>
              <button
                type="button"
                className="al-button"
                onClick={() =>
                  patchTemplate({
                    parameters: [
                      ...template.parameters,
                      {
                        key: 'param' + (template.parameters.length + 1),
                        label: '',
                        type: 'text',
                        required: true,
                        defaultValue: '',
                      },
                    ],
                  })
                }
              >
                <IconPlus size={16} />
                新增参数
              </button>
            </div>
            <div className="al-parameter-table">
              <div className="al-parameter-table__head">
                <span>显示名称</span>
                <span>参数键</span>
                <span>类型</span>
                <span>必填</span>
                <span>默认值</span>
                <span>约束</span>
                <span />
              </div>
              {template.parameters.map((param, index) => (
                <React.Fragment key={index}>
                  <div className="al-parameter-table__row" key={index}>
                    <input
                      aria-label={`参数 ${index + 1} 显示名称`}
                      value={param.label}
                      onChange={(event) =>
                        patchTemplate({
                          parameters: template.parameters.map((item, i) =>
                            i === index ? { ...item, label: event.target.value } : item,
                          ),
                        })
                      }
                    />
                    <input
                      aria-label={`参数 ${index + 1} 键`}
                      aria-invalid={
                        !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(param.key) ||
                        template.parameters.some((item, i) => i !== index && item.key === param.key)
                      }
                      value={param.key}
                      onChange={(event) =>
                        patchTemplate({
                          parameters: template.parameters.map((item, i) =>
                            i === index ? { ...item, key: event.target.value } : item,
                          ),
                        })
                      }
                    />
                    <select
                      aria-label={`参数 ${index + 1} 类型`}
                      value={param.type}
                      onChange={(event) =>
                        patchTemplate({
                          parameters: template.parameters.map((item, i) =>
                            i === index
                              ? {
                                  ...item,
                                  type: event.target.value as LinkParameter['type'],
                                  defaultValue: '',
                                  pattern: undefined,
                                  patternMessage: undefined,
                                  minItems: undefined,
                                  maxItems: undefined,
                                  options: undefined,
                                }
                              : item,
                          ),
                        })
                      }
                    >
                      <option value="text">文本</option>
                      <option value="number">数字</option>
                      <option value="path">路径</option>
                      <option value="array">数组</option>
                      <option value="enum">枚举</option>
                    </select>
                    <input
                      type="checkbox"
                      aria-label={`参数 ${index + 1} 必填`}
                      checked={param.required}
                      onChange={(event) =>
                        patchTemplate({
                          parameters: template.parameters.map((item, i) =>
                            i === index ? { ...item, required: event.target.checked } : item,
                          ),
                        })
                      }
                    />
                    <LinkParameterInput
                      param={{ ...param, label: `参数 ${index + 1} 默认值` }}
                      value={param.defaultValue}
                      onChange={(value) =>
                        patchTemplate({
                          parameters: template.parameters.map((item, i) =>
                            i === index ? { ...item, defaultValue: value } : item,
                          ),
                        })
                      }
                    />
                    <LinkParameterConstraints
                      param={param}
                      onChange={(patch) =>
                        patchTemplate({
                          parameters: template.parameters.map((item, i) =>
                            i === index ? { ...item, ...patch } : item,
                          ),
                        })
                      }
                    />
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`删除参数 ${index + 1}`}
                      onClick={() =>
                        patchTemplate({
                          parameters: template.parameters.filter((_, i) => i !== index),
                        })
                      }
                    >
                      <IconTrash size={16} />
                    </button>
                  </div>
                </React.Fragment>
              ))}
            </div>
            <details className="al-template-preview">
              <summary>实时预览与测试</summary>
              <div className="al-sample-fields">
                {template.parameters.map((param, index) => (
                  <div className="al-field" key={index}>
                    {param.label || param.key}
                    <LinkParameterInput
                      param={param}
                      value={sample[param.key] ?? param.defaultValue}
                      onChange={(value) => setSample((old) => ({ ...old, [param.key]: value }))}
                    />
                  </div>
                ))}
              </div>
              <output className="al-preview-output">{preview || previewError}</output>
              {preview && (
                <button
                  type="button"
                  className="al-button"
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(preview)
                      .catch((cause) => setError(message(cause)))
                  }
                >
                  复制预览链接
                </button>
              )}
            </details>
            {tested && (
              <div className="app-link-feedback is-success" role="status">
                {tested}
              </div>
            )}
          </>
        )}
        {error && (
          <div className="app-link-feedback is-error" role="alert">
            {error}
          </div>
        )}
      </div>
      <footer className="al-editor-dialog__footer">
        <span className="app-link-muted">
          {busy ? '正在保存…' : template ? '只影响之后新建的连接' : '配置保存在本机'}
        </span>
        <div className="al-actions">
          {template && (
            <button
              type="button"
              className="al-button"
              disabled={busy || !preview}
              onClick={() => {
                setError('');
                setTested('');
                void window.todoList.appLink
                  .test({ application: app, templateId: template.id, parameters: sample })
                  .then((response) => {
                    result(response);
                    setTested('已请求打开应用');
                  })
                  .catch((cause) => setError(message(cause)));
              }}
            >
              <IconExternal size={16} />
              测试打开
            </button>
          )}
          <button type="button" className="al-button" disabled={busy || extracting} onClick={close}>
            取消
          </button>
          <button
            type="button"
            className="al-button al-button--primary"
            disabled={busy || extracting}
            onClick={() => void save()}
          >
            {busy ? '保存中…' : template ? '保存模板' : isNew ? '创建并配置' : '保存应用'}
          </button>
        </div>
      </footer>
      {showInstalled && (
        <InstalledApplicationPicker
          onClose={() => setShowInstalled(false)}
          onChoose={(icon) => {
            setApp((old) => ({
              ...old,
              icon: icon.icon,
              name: old.name.trim() ? old.name : icon.name,
            }));
            setShowInstalled(false);
            setShowIcons(false);
            iconTrigger.current?.focus();
          }}
        />
      )}
    </dialog>
  );
}

function PresetDialog({
  onClose,
  onChoose,
  existing,
}: {
  onClose: () => void;
  onChoose: (app: LinkApplication) => void;
  existing: LinkAppEntry[];
}): React.ReactElement {
  const dialog = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(APP_LINK_PRESETS[0]!);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const presets = APP_LINK_PRESETS.filter((item) =>
    item.name.toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <dialog
      ref={dialog}
      className="al-editor-dialog al-preset-dialog"
      aria-label="从模板创建应用"
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="link-settings-dialog__header">
        <div>
          <h2>从模板创建应用</h2>
          <p>包含应用信息和一组链接模板，创建后可以独立编辑。</p>
        </div>
        <button type="button" className="icon-btn" aria-label="关闭模板选择" onClick={onClose}>
          <IconClose size={18} />
        </button>
      </header>
      <div className="al-editor-dialog__body">
        <label className="app-search">
          <IconSearch size={16} />
          <input
            aria-label="搜索应用模板"
            placeholder="搜索应用模板"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <div className="al-preset-grid">
          {presets.map((app) => (
            <button
              type="button"
              className={`al-preset-tile${selected.id === app.id ? ' is-active' : ''}`}
              aria-pressed={selected.id === app.id}
              key={app.id}
              onClick={() => setSelected(app)}
            >
              <Mark value={app.icon} />
              <strong>{app.name}</strong>
              <small>包含 {app.templates.length} 个链接模板</small>
            </button>
          ))}
        </div>
        {!presets.length ? (
          <p className="app-link-empty">没有找到匹配的应用模板，可手动创建或导入配置。</p>
        ) : (
          <>
            <h3>包含的链接模板</h3>
            <div className="al-preset-templates">
              {selected.templates.map((template) => (
                <span key={template.id}>
                  <AppLinkIcon value={template.icon} size={16} />
                  {template.name}
                </span>
              ))}
            </div>
            <p className="app-link-muted">协议：{selected.scheme}://</p>
            <p className="app-link-muted">来源：{selected.source}</p>
            {existing.some((app) => app.scheme === selected.scheme) && (
              <div className="app-link-feedback">
                已有相同协议应用；下一步可预览配置，再另存为新应用。
              </div>
            )}
          </>
        )}
      </div>
      <footer className="al-editor-dialog__footer">
        <button type="button" className="al-button" onClick={onClose}>
          <IconChevronLeft size={16} />
          返回
        </button>
        <button
          type="button"
          className="al-button al-button--primary"
          disabled={!presets.length}
          onClick={() =>
            onChoose({
              ...structuredClone(selected),
              id: crypto.randomUUID(),
              templates: selected.templates.map((template) => ({
                ...structuredClone(template),
                id: crypto.randomUUID(),
              })),
            })
          }
        >
          预览并创建
          <IconChevronRight size={16} />
        </button>
      </footer>
    </dialog>
  );
}
