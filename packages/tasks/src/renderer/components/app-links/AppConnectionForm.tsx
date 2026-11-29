import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LinkParameterInput } from './LinkParameterFields';
import { AppGrid, Mark, message, result, useLinkApps } from './AppLinkUI';
import {
  renderAppLink,
  type AppLinkInput,
  type AppLinkSnapshot,
  type LinkAppEntry,
  type LinkTemplate,
} from '@ai-todo/contracts';
import { IconChevronLeft, IconPlus, IconSearch, IconSettings } from '@ai-todo/app-ui';
import { LinkSettingsDialog } from './LinkSettingsPane';
import { PinnedApplicationsDialog } from './PinnedApplicationsDialog';

export interface AppConnectionDraft {
  url: string;
  title: string;
  description: string;
  appLink: AppLinkInput;
  replaceTemplate?: boolean;
}
export function AppConnectionForm({
  onSave,
  busy,
  setBusy,
  setError,
  snapshot,
  initialTitle = '',
  initialDescription = '',
  onStepChange,
  onCancel,
}: {
  onSave: (draft: AppConnectionDraft) => Promise<void>;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  setError: (error: string | null) => void;
  snapshot?: AppLinkSnapshot;
  initialTitle?: string;
  initialDescription?: string;
  onStepChange?: (step: 'apps' | 'templates' | 'parameters') => void;
  onCancel?: () => void;
}): React.ReactElement {
  const { apps, loading, error, refresh } = useLinkApps();
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [appId, setAppId] = useState(snapshot?.app.id ?? '');
  const [templateId, setTemplateId] = useState(snapshot?.template.id ?? '');
  const [step, setStep] = useState<'apps' | 'templates' | 'parameters'>(
    snapshot ? 'parameters' : 'apps',
  );
  useEffect(() => {
    onStepChange?.(step);
  }, [step, onStepChange]);
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>(
    snapshot ? { [snapshot.template.id]: snapshot.parameters } : {},
  );
  const [titles, setTitles] = useState<Record<string, string>>(
    snapshot ? { [snapshot.template.id]: initialTitle } : {},
  );
  const [descriptions, setDescriptions] = useState<Record<string, string>>(
    snapshot ? { [snapshot.template.id]: initialDescription } : {},
  );
  const [manage, setManage] = useState(false);
  const [hovered, setHovered] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [pinPicker, setPinPicker] = useState(false);
  const submitting = useRef(false);
  const pickerScroll = useRef<HTMLDivElement>(null);
  const pickerPosition = useRef(0);
  useEffect(() => {
    if (step !== 'apps') return;
    const frame = requestAnimationFrame(() => {
      if (pickerScroll.current) pickerScroll.current.scrollTop = pickerPosition.current;
    });
    return () => cancelAnimationFrame(frame);
  }, [step]);
  const activeSnapshot = replacing ? undefined : snapshot;
  const latestTemplate =
    snapshot &&
    apps
      .find((item) => item.id === snapshot.app.id)
      ?.templates.find((item) => item.id === snapshot.template.id);
  const app = activeSnapshot
    ? { ...activeSnapshot.app, templates: [activeSnapshot.template], enabled: true }
    : apps.find((item) => item.id === appId);
  const template =
    activeSnapshot?.template ?? app?.templates.find((item) => item.id === templateId);
  const parameters =
    drafts[templateId] ??
    Object.fromEntries(template?.parameters.map((param) => [param.key, param.defaultValue]) ?? []);
  const preview = useMemo(() => {
    if (!template || !app) return { url: '', error: '' };
    try {
      return { url: renderAppLink(template, app.scheme, parameters), error: '' };
    } catch (cause) {
      return { url: '', error: message(cause) };
    }
  }, [template, app, parameters]);
  const chooseApp = (chosen: LinkAppEntry): void => {
    pickerPosition.current = pickerScroll.current?.scrollTop ?? 0;
    setAppId(chosen.id);
    setTemplateId('');
    setHovered('');
    setError(null);
    if (!chosen.templates.some((item) => item.enabled)) {
      setManage(true);
      return;
    }
    setStep('templates');
  };
  const pin = async (chosen: LinkAppEntry): Promise<void> => {
    try {
      result(await window.todoList.appLink.pin(chosen.id, !chosen.pinned));
      await refresh();
    } catch (cause) {
      setError(message(cause));
    }
  };
  const enabled = apps.filter((item) => item.enabled);
  const available = enabled.filter((item) =>
    item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  );
  const recent = [...enabled]
    .filter((item) => item.lastUsedAt)
    .sort((a, b) => b.lastUsedAt! - a.lastUsedAt!)
    .slice(0, 4);
  const fixed = enabled.filter((item) => item.pinned);
  const submit = async (): Promise<void> => {
    if (!app || !template || !preview.url || submitting.current || busy) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      await onSave({
        url: preview.url,
        title: titles[template.id]?.trim() || template.name,
        description: descriptions[template.id]?.trim() || '',
        appLink: { appId: app.id, templateId: template.id, parameters },
        replaceTemplate: replacing,
      });
    } catch (cause) {
      setError(message(cause));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  return (
    <div className="app-connection" data-step={step}>
      {step === 'apps' ? (
        <>
          <div className="app-connection__scroll" ref={pickerScroll}>
            {loading && <div className="app-links-skeleton" aria-label="正在加载应用" />}
            {error && (
              <div className="app-link-feedback is-error" role="alert">
                {error}
                <button type="button" onClick={() => void refresh()}>
                  重试
                </button>
              </div>
            )}
            {!loading && !error && (
              <>
                <div className="app-shortcuts">
                  <section>
                    <h3>最近</h3>
                    {recent.length ? (
                      <AppGrid
                        apps={recent}
                        onChoose={chooseApp}
                        onPin={(chosen) => void pin(chosen)}
                      />
                    ) : (
                      <p className="app-link-empty">使用后显示在这里</p>
                    )}
                  </section>
                  <section>
                    <div className="app-shortcuts__heading">
                      <h3>固定</h3>
                      <button
                        type="button"
                        className="app-shortcuts__add"
                        title="添加或管理固定应用"
                        aria-label="管理固定应用"
                        onClick={() => setPinPicker(true)}
                      >
                        <IconPlus size={15} />
                      </button>
                    </div>
                    {fixed.length > 0 && (
                      <AppGrid
                        apps={fixed}
                        onChoose={chooseApp}
                        onPin={(chosen) => void pin(chosen)}
                      />
                    )}
                  </section>
                </div>
                <section className="app-all">
                  <div className="app-all__heading">
                    <h3>
                      全部应用 <span>· {available.length}</span>
                    </h3>
                    <button
                      type="button"
                      className="app-shortcuts__add"
                      title="搜索应用"
                      aria-label="搜索应用"
                      aria-expanded={searchOpen}
                      onClick={() => {
                        setSearchOpen(!searchOpen);
                        if (searchOpen) setSearch('');
                      }}
                    >
                      <IconSearch size={15} />
                    </button>
                    {searchOpen && (
                      <label className="app-search">
                        <IconSearch size={16} />
                        <input
                          autoFocus
                          aria-label="搜索应用"
                          placeholder="搜索应用"
                          value={search}
                          onChange={(event) => setSearch(event.target.value)}
                        />
                      </label>
                    )}
                  </div>
                  <AppGrid
                    apps={available}
                    onChoose={chooseApp}
                    onPin={(chosen) => void pin(chosen)}
                  />
                  {!available.length && (
                    <div className="app-connection__empty">
                      <strong>{search ? '没有找到匹配的应用' : '添加你的第一个应用'}</strong>
                      <p>
                        {search
                          ? '试试其他名称，或到设置中添加应用。'
                          : '从应用模板创建，或自动发现本机应用。'}
                      </p>
                      {!search && (
                        <button type="button" className="al-button" onClick={() => setManage(true)}>
                          <IconSettings size={16} />
                          管理应用
                        </button>
                      )}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="app-connection__scroll">
            <div className="app-connection__breadcrumb">
              {!activeSnapshot && (
                <button
                  type="button"
                  className="al-button"
                  disabled={busy}
                  onClick={() => {
                    setStep(step === 'parameters' ? 'templates' : 'apps');
                    setError(null);
                  }}
                >
                  <IconChevronLeft size={16} />
                  返回
                </button>
              )}
              <Mark value={app?.icon ?? 'link'} />
              <strong>
                {app?.name}
                {step === 'parameters' && template ? ' / ' + template.name : ''}
              </strong>
            </div>
            {step === 'templates' ? (
              <section className="app-templates">
                <h3>
                  链接模板{' '}
                  <span>· {app?.templates.filter((item) => item.enabled).length ?? 0}</span>
                </h3>
                <div className="app-template-grid" onMouseLeave={() => setHovered('')}>
                  {app?.templates
                    .filter((item) => item.enabled)
                    .map((item) => (
                      <button
                        type="button"
                        className="app-template-tile"
                        key={item.id}
                        onMouseEnter={() => setHovered(item.id)}
                        onFocus={() => setHovered(item.id)}
                        onClick={() => {
                          setTemplateId(item.id);
                          setStep('parameters');
                          setError(null);
                        }}
                      >
                        <Mark value={item.icon} />
                        <strong>{item.name}</strong>
                      </button>
                    ))}
                </div>
                {hovered && (
                  <TemplateDescription
                    template={app?.templates.find((item) => item.id === hovered)}
                  />
                )}
              </section>
            ) : (
              template && (
                <>
                  {activeSnapshot && (
                    <>
                      <div className="app-link-feedback">
                        原模板 v{activeSnapshot.template.version}
                        {latestTemplate &&
                        latestTemplate.version !== activeSnapshot.template.version
                          ? ` · 最新 v${latestTemplate.version}`
                          : ' · 保留原参数和规则'}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (
                              window.confirm(
                                '更换模板将使用新选择的链接规则。原链接在保存前保持不变，是否继续？',
                              )
                            ) {
                              setReplacing(true);
                              setStep('apps');
                              setError(null);
                            }
                          }}
                        >
                          更换模板
                        </button>
                      </div>
                      {latestTemplate &&
                        latestTemplate.version !== activeSnapshot.template.version && (
                          <details className="app-link-difference">
                            <summary>查看模板差异</summary>
                            <strong>原模板 v{activeSnapshot.template.version}</strong>
                            <code>{activeSnapshot.template.content}</code>
                            <strong>当前模板 v{latestTemplate.version}</strong>
                            <code>{latestTemplate.content}</code>
                            <p>
                              新参数：
                              {latestTemplate.parameters.map((param) => param.label).join('、')}
                            </p>
                          </details>
                        )}
                    </>
                  )}
                  <div className="app-parameter-fields">
                    {template.parameters.map((param) => (
                      <div className="al-field" key={param.key}>
                        {param.label}
                        {param.required ? ' *' : '（可选）'}
                        <LinkParameterInput
                          param={{
                            ...param,
                            label: param.label + (param.required ? ' *' : '（可选）'),
                          }}
                          autoFocus={param === template.parameters[0]}
                          value={parameters[param.key] ?? ''}
                          onChange={(value) =>
                            setDrafts((old) => ({
                              ...old,
                              [templateId]: { ...parameters, [param.key]: value },
                            }))
                          }
                        />
                      </div>
                    ))}
                  </div>
                  <label className="al-field">
                    显示名称 <span>（可选）</span>
                    <input
                      value={titles[templateId] ?? ''}
                      placeholder={template.name}
                      onChange={(event) =>
                        setTitles((old) => ({ ...old, [templateId]: event.target.value }))
                      }
                    />
                  </label>
                  <label className="al-field">
                    备注 <span>（可选）</span>
                    <textarea
                      rows={2}
                      value={descriptions[templateId] ?? ''}
                      onChange={(event) =>
                        setDescriptions((old) => ({ ...old, [templateId]: event.target.value }))
                      }
                    />
                  </label>
                  <div className="app-link-preview">
                    <h3>生成的链接</h3>
                    <output aria-label="生成的链接">
                      {preview.url ? preview.url.replace('?', '\n?') : preview.error}
                    </output>
                  </div>
                  {!snapshot && (
                    <div className="app-connection__save-guidance">
                      <p>应用图标 + 模板图标显示在保存后的链接项中。</p>
                      <div className="app-link-feedback">
                        填写完整后可保存；应用内打开由用户点击触发
                      </div>
                    </div>
                  )}
                </>
              )
            )}
          </div>
          <footer className="app-connection__footer">
            <span>
              {step === 'parameters' ? '保存连接后，点击才会打开应用' : '选择功能后填写参数'}
            </span>
            {step === 'parameters' && (
              <div className="app-connection__save-actions">
                {onCancel && (
                  <button type="button" className="al-button" disabled={busy} onClick={onCancel}>
                    取消
                  </button>
                )}
                <button
                  type="button"
                  className="file-dialog__primary"
                  disabled={busy || !preview.url}
                  onClick={() => void submit()}
                >
                  {busy ? '保存中…' : snapshot ? '保存修改' : '保存连接'}
                </button>
              </div>
            )}
          </footer>
        </>
      )}
      {manage && (
        <LinkSettingsDialog
          selectedId={appId}
          onClose={() => {
            setManage(false);
            void refresh();
          }}
        />
      )}
      {pinPicker && (
        <PinnedApplicationsDialog
          apps={apps}
          onToggle={async (app) => {
            result(await window.todoList.appLink.pin(app.id, !app.pinned));
            await refresh();
          }}
          onClose={() => setPinPicker(false)}
          onManage={() => {
            setPinPicker(false);
            setManage(true);
          }}
        />
      )}
    </div>
  );
}
function TemplateDescription({ template }: { template?: LinkTemplate }): React.ReactElement | null {
  return template ? (
    <div className="app-template-description">
      <strong>{template.name}</strong>
      <p>{template.description || '填写参数后生成链接'}</p>
      <span>
        {template.parameters.length
          ? '需要填写：' + template.parameters.map((item) => item.label).join('、')
          : '无需填写参数'}
      </span>
    </div>
  ) : null;
}
