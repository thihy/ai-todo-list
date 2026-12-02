import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconClose, IconSend } from '@ai-todo/app-ui';
import type { SkillItem } from '@ai-todo/contracts';
import './assistant-capabilities.css';

export interface AssistantCapabilityPanel {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly icon?: string;
  readonly order: number;
  readonly command?: string;
  readonly placement?: 'toolbar' | 'composer' | 'both';
  readonly presentation?: 'popover' | 'dialog';
  readonly Component: React.ComponentType<{
    onCompose?: (prompt: string) => void;
  }>;
}

export interface AssistantCapabilitiesProps {
  onCompose: (prompt: string) => void;
  capabilities?: readonly AssistantCapabilityPanel[];
}

export function CapabilityIcon({ kind }: { kind: string }) {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{kind === 'automation' ? <><circle cx="12" cy="12" r="8" /><path d="M12 7v5l3 2M8 2h8M20 5l1 1" /></> : <><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" /><path d="m4 7.5 8 4.5 8-4.5M12 12v9" /></>}</svg>;
}

export const AssistantCapabilities: React.FC<AssistantCapabilitiesProps> = ({
  onCompose,
  capabilities = [],
}) => {
  const [panelId, setPanelId] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const buttons = useRef<Record<string, HTMLButtonElement | null>>({});
  const popover = useRef<HTMLDivElement>(null);
  const popoverId = useId();
  const [position, setPosition] = useState({ left: 0, top: 0, width: 420, anchor: 360, height: 580 });
  const selected = capabilities.find(capability => capability.id === panelId) ?? null;
  const selectedPresentation = panelId === 'skills'
    ? 'dialog'
    : selected?.presentation ?? 'popover';
  useEffect(() => {
    const open = (event: Event) => {
      const value = (event as CustomEvent).detail;
      if (value === 'skills' || capabilities.some(capability => capability.id === value)) {
        setPanelId(value);
      }
    };
    window.addEventListener('assistant:capability', open);
    return () => window.removeEventListener('assistant:capability', open);
  }, [capabilities]);
  useEffect(() => {
    if (selectedPresentation === 'dialog' && dialog.current && !dialog.current.open) {
      dialog.current.showModal();
    }
  }, [panelId, selectedPresentation]);
  useLayoutEffect(() => {
    if (selectedPresentation !== 'popover') return;
    const place = () => {
      const anchor = panelId ? buttons.current[panelId]?.getBoundingClientRect() : undefined;
      if (!anchor) return;
      if (!anchor.width || !anchor.height || anchor.left < 0 || anchor.right > window.innerWidth || anchor.bottom > window.innerHeight) { setPanelId(null); return; }
      const width = Math.min(420, window.innerWidth - 24);
      const left = Math.max(12, Math.min(anchor.right - width + 40, window.innerWidth - width - 12));
      const top = anchor.bottom + 12;
      setPosition({ left, top, width, anchor: Math.max(16, Math.min(width - 16, anchor.left + anchor.width / 2 - left)), height: Math.max(120, Math.min(660, window.innerHeight - top - 16)) });
    };
    place();
    popover.current?.focus();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [panelId, selectedPresentation]);
  useEffect(() => {
    if (selectedPresentation !== 'popover') return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      const anchor = panelId ? buttons.current[panelId] : null;
      if (!popover.current?.contains(target) && !anchor?.contains(target)) setPanelId(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const activePopover = popover.current;
      if (
        !activePopover?.contains(event.target as Node) &&
        !activePopover?.contains(document.activeElement)
      ) return;
      event.preventDefault(); event.stopPropagation(); setPanelId(null);
      if (panelId) buttons.current[panelId]?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape, true);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape, true); };
  }, [panelId, selectedPresentation]);
  const compose = (prompt: string) => { setPanelId(null); onCompose(prompt); };
  const toolbarCapabilities = capabilities.filter(
    capability => (capability.placement ?? 'toolbar') !== 'composer',
  );
  return <>
    {toolbarCapabilities.map(capability => <button key={capability.id} ref={element => { buttons.current[capability.id] = element; }} type="button"
      className={'icon-btn' + (panelId === capability.id ? ' is-capability-active' : '')}
      aria-label={capability.label} title={`${capability.label}${capability.command ? ` · /${capability.command}` : ''}`}
      aria-haspopup={capability.presentation === 'dialog' ? 'dialog' : 'dialog'}
      aria-expanded={panelId === capability.id} aria-controls={panelId === capability.id ? popoverId : undefined}
      onClick={() => setPanelId(value => value === capability.id ? null : capability.id)}><CapabilityIcon kind={capability.icon ?? capability.id} /></button>)}
    <button ref={element => { buttons.current.skills = element; }} type="button" className="icon-btn" aria-label="技能" title="技能 · /skills"
      aria-expanded={panelId === 'skills'} onClick={() => setPanelId(value => value === 'skills' ? null : 'skills')}><CapabilityIcon kind="skills" /></button>
    {selected && selected.presentation !== 'dialog' && createPortal(<div ref={popover} id={popoverId} className="assistant-capability-popover" role="dialog" aria-label={selected.label} aria-modal="false" tabIndex={-1}
      style={{ left: position.left, top: position.top, width: position.width, maxHeight: position.height, '--assistant-capability-anchor': position.anchor + 'px' } as React.CSSProperties}>
      <selected.Component onCompose={compose} />
    </div>, document.body)}
    {panelId === 'skills' && createPortal(<dialog ref={dialog} className="capability-dialog" aria-label="技能管理" onCancel={() => setPanelId(null)}>
      <header className="capability-dialog__header"><div className="capability-dialog__title"><CapabilityIcon kind="skills" /><h2>技能</h2></div><button className="icon-btn capability-dialog__close" type="button" aria-label="关闭管理面板" onClick={() => setPanelId(null)}><IconClose size={16} /></button></header>
      <div className="capability-dialog__body"><SkillsPane onCompose={compose} /></div>
    </dialog>, document.body)}
    {selected?.presentation === 'dialog' && createPortal(<dialog ref={dialog} className="capability-dialog" aria-label={`${selected.label}管理`} onCancel={() => setPanelId(null)}>
      <header className="capability-dialog__header"><div className="capability-dialog__title"><CapabilityIcon kind={selected.icon ?? selected.id} /><h2>{selected.label}</h2></div><button className="icon-btn capability-dialog__close" type="button" aria-label="关闭管理面板" onClick={() => setPanelId(null)}><IconClose size={16} /></button></header>
      <div className="capability-dialog__body"><selected.Component onCompose={compose} /></div>
    </dialog>, document.body)}
  </>;
};

function SkillsPane({ onCompose }: { onCompose: (prompt: string) => void }) {
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [query, setQuery] = useState(''); const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [installing, setInstalling] = useState(false);
  const [installingBundled, setInstallingBundled] = useState(false);
  const reload = useCallback(async () => {
    setLoading(true);
    try { const result = await window.todoList.skill.list(); if (!result.ok) throw new Error(result.message); setSkills(result.data); }
    catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  const install = async () => {
    setInstalling(true); setNotice('');
    try { const result = await window.todoList.skill.install(); if (!result.ok) throw new Error(result.message); if (result.data) { setNotice(`已安装 ${result.data.name}，稍后刷新可查看。`); await new Promise((resolve) => setTimeout(resolve, 600)); await reload(); } }
    catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
    finally { setInstalling(false); }
  };
  const installPluginDevelopment = async () => {
    setInstallingBundled(true); setNotice('');
    try {
      const result = await window.todoList.skill.installBundled('plugin-development');
      if (!result.ok) throw new Error(result.message);
      setNotice(`已安装 ${result.data.name} 到 ${result.data.path}`);
      await reload();
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
    finally { setInstallingBundled(false); }
  };
  const pluginDevelopmentInstalled = skills.some((item) => item.name === 'plugin-development');
  const filtered = skills.filter((item) => `${item.name} ${item.description}`.toLowerCase().includes(query.toLowerCase()));
  const showPluginDevelopment = !pluginDevelopmentInstalled
    && (!query || '插件开发 plugin-development'.toLowerCase().includes(query.toLowerCase()));
  const sourceLabel = (source: string) => {
    if (source === 'application') return '应用';
    if (source === 'plugin') return '插件';
    if (source === 'custom') return '全局 / 自定义';
    return source.startsWith('plugin:') ? `插件 · ${source.slice('plugin:'.length)}` : source;
  };
  const sourceKind = (source: string) => {
    if (source === 'application') return 'application';
    if (source === 'custom') return 'custom';
    return source === 'plugin' || source.startsWith('plugin:') ? 'plugin' : 'other';
  };

  const renderSkillCard = (item: SkillItem) => <article className="skill-card" key={item.name} data-source-kind={sourceKind(item.source)}>
    <div className="skill-card__top">
      <span className="skill-card__icon"><CapabilityIcon kind="skills" /></span>
      <div className="skill-card__heading">
        <strong>{item.name}</strong>
        <span>{sourceLabel(item.source)}</span>
      </div>
    </div>
    <p className="skill-card__description">{item.description}</p>
    {item.path && <details className="skill-card__path"><summary>来源目录</summary><code>{item.path}</code></details>}
    <div className="skill-card__footer">
      <button
        className="skill-card__use"
        type="button"
        disabled={!item.userInvocable}
        onClick={() => onCompose(`请使用 ${item.name} 技能，`)}
        aria-label={`在对话中使用 ${item.name}`}
        title={`在对话中使用 ${item.name}`}
      ><IconSend size={15} /></button>
    </div>
  </article>;

  return <section className="skills-pane">
    <span className="capability-eyebrow">你的助手，也有拿手好戏</span><h3>让技能随时待命</h3><p className="muted">发现全局、自定义和已启用插件提供的技能，随时用于当前对话。</p>
    <div className="skills-pane__toolbar"><input className="input" type="search" aria-label="搜索技能" placeholder={`搜索 ${skills.length} 个技能…`} value={query} onChange={(event) => setQuery(event.target.value)} /><button className="btn-secondary" type="button" disabled={loading} onClick={() => { setNotice(''); void reload(); }}>刷新</button><button className="btn-primary" type="button" disabled={installing} onClick={() => void install()}>{installing ? '安装中…' : '安装技能'}</button></div>
    {notice && <p role="status" className="capability-notice">{notice}</p>}
    {!loading && showPluginDevelopment && <article className="skill-card skill-card--bundled">
      <div className="skill-card__top">
        <span className="skill-card__icon"><CapabilityIcon kind="skills" /></span>
        <div className="skill-card__heading">
          <strong>插件开发</strong>
          <span>随应用提供</span>
        </div>
      </div>
      <p>安装 AI待办插件开发指南，包括 Git worktree、隔离数据目录和构建产物验收流程。</p>
      <div className="skill-card__footer">
        <button className="btn-primary" type="button" disabled={installingBundled} onClick={() => void installPluginDevelopment()}>{installingBundled ? '安装中…' : '安装插件开发技能'}</button>
      </div>
    </article>}
    {loading
      ? <div className="capability-skeleton" role="status">正在读取技能…</div>
      : !filtered.length
        ? <div className="capability-empty"><strong>{query ? '没有匹配的技能' : '把常用方法变成技能'}</strong><p>{query ? '试试其他名称或关键词。' : '选择一个包含 SKILL.md 的文件夹，即可安装。'}</p></div>
        : <div className="skill-grid">{filtered.map((item) => renderSkillCard(item))}</div>}
    <p className="capability-footnote">来自全局、自定义与已启用插件 · 权限沿用当前会话</p>
  </section>;
}
