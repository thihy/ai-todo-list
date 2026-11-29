import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type HTMLAttributes, type ReactNode, type SVGProps } from 'react';
import { createPortal } from 'react-dom';
import { ExternalWebLink, IconChevronDown, IconChevronRight } from '@ai-todo/app-ui';
import type { DisclosureRowProps, DiffHunk, DiffBlockProps, ReadBlockProps, SearchBlockProps, TerminalBlockProps, WebBlockProps, JsonTreeProps } from './types';
import './ui.css';
export * from './types';
export { MarkdownText, CodeBlock, JsonBlock } from './markdown';
import { MarkdownText } from './markdown';

export function Button({ variant = 'ghost', size = 'md', icon, className, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'outline' | 'toolbar'; size?: 'md' | 'sm'; icon?: ReactNode }) { return <button type="button" {...props} className={`ai-button ai-button--${variant} ai-button--${size} ${className ?? ''}`}>{icon}{children}</button>; }
export function Pill(props: HTMLAttributes<HTMLSpanElement>) { return <span {...props} className={`ai-pill ${props.className ?? ''}`} />; }
export function Modal({ open, onClose, title, description, closeLabel = '关闭', footer, children, className, contentClassName, headless, dismissOnBackdrop = true }: { open: boolean; onClose(): void; title: string; description?: string; closeLabel?: string; footer?: ReactNode; children?: ReactNode; className?: string; contentClassName?: string; headless?: boolean; dismissOnBackdrop?: boolean }) {
  const ref = useRef<HTMLDivElement>(null); const titleId = useId();
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); }
      if (event.key === 'Tab') {
        const targets = [...(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href], [tabindex="0"]') ?? [])];
        const first = targets[0], last = targets.at(-1);
        if (!first) { event.preventDefault(); return; }
        if (event.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', keydown); return () => { document.removeEventListener('keydown', keydown); previous?.focus(); };
  }, [open, onClose]);
  return open ? createPortal(<div className="ai-modal-mask" onMouseDown={event => { if (dismissOnBackdrop && event.target === event.currentTarget) onClose(); }}><div ref={ref} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className={`ai-modal ${className ?? ''}`}>{!headless && <header><h2 id={titleId}>{title}</h2><Button aria-label={closeLabel} onClick={onClose}>×</Button>{description && <p>{description}</p>}</header>}<div className={contentClassName}>{children}</div>{footer && <footer>{footer}</footer>}</div></div>, document.body) : null;
}
export function DisclosureRow(props: DisclosureRowProps) {
  return <div className={props.className}>
    <div className={`ai-disclosure ${props.rowClassName ?? ''}`} onClick={event => {
      if (props.expandable && props.expandOnRowClick && !(event.target as HTMLElement).closest('button,a,input,select,textarea,[role="button"]')) props.onToggle();
    }}>
      <span className={props.leadingClassName}>{props.icon}</span>
      {props.expandable ? <button type="button" data-disclosure-header aria-expanded={props.open} onClick={props.onToggle} className={props.titleClassName}>{props.title}</button> : <span className={props.titleClassName}>{props.title}</span>}
      {props.expandable && <button type="button" data-disclosure-toggle className={`ai-disclosure__toggle ${props.chevronClassName ?? ''}`} aria-label={`${props.open ? '收起' : '展开'}${props.title}`} aria-expanded={props.open} title={props.open ? '收起详情' : '展开详情'} onClick={props.onToggle}>{props.open ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}</button>}
      {(!props.open || props.keepContentWhenOpen) && props.collapsedContent}
    </div>
    {props.open && props.children}
  </div>;
}
export function StateDot({ state }: { state: string }) { return <span className={`ai-state-dot ai-state-dot--${state}`} aria-hidden />; }
function TextBlock({ text, maxLines = 16, className, copy = '复制', copied = '已复制' }: { text: string; maxLines?: number; className?: string; copy?: string; copied?: string }) {
  const [expanded, setExpanded] = useState(false), [didCopy, setDidCopy] = useState(false);
  const lines = text.split('\n'), hidden = Math.max(0, lines.length - maxLines);
  return <div className={`ai-text-block ${className ?? ''}`}><div className="ai-code__toolbar"><Button size="sm" onClick={() => { void navigator.clipboard.writeText(text).then(() => setDidCopy(true)); }}>{didCopy ? copied : copy}</Button></div><pre>{!expanded && hidden ? lines.slice(0, maxLines).join('\n') : text}</pre>{hidden > 0 && <Button size="sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? '折叠' : `展开剩余 ${hidden} 行`}</Button>}</div>;
}
export function diffTotals(diffs: DiffHunk[]) { return diffs.reduce((sum, diff) => ({ added: sum.added + (diff.newText ? diff.newText.replace(/\n$/, '').split('\n').length : 0), removed: sum.removed + (diff.oldText ? diff.oldText.replace(/\n$/, '').split('\n').length : 0) }), { added: 0, removed: 0 }); }
export function DiffBlock({ diffs, maxLines, className, labels }: DiffBlockProps) { return <div className={className}>{diffs.map((diff, index) => <section key={index}><strong>{diff.path}</strong><TextBlock text={[...(diff.oldText ?? '').split('\n').filter((line, i, lines) => line || i < lines.length - 1).map(line => `- ${line}`), ...diff.newText.split('\n').map(line => `+ ${line}`)].join('\n')} maxLines={maxLines} copy={labels.copy} copied={labels.copied} /></section>)}</div>; }
export function ReadBlock({ lines, label, totalLines, maxLines, className, labels }: ReadBlockProps) { return <section className={className}>{label && <strong>{label}</strong>}<TextBlock text={lines.map(line => `${line.number}  ${line.text}`).join('\n')} maxLines={maxLines} copy={labels.copy} copied={labels.copied} /><small>{labels.window(lines.length, totalLines)}</small></section>; }
export function SearchBlock(props: SearchBlockProps) { const text = props.kind === 'paths' ? props.paths.join('\n') : props.files.map(file => `${file.path}\n${file.matches.map(match => `${match.lineNumber}: ${match.line}`).join('\n')}`).join('\n\n'); return <section className={props.className}><TextBlock text={text || props.labels.noResults} maxLines={props.maxLines} copy={props.labels.copy} copied={props.labels.copied} /></section>; }
export function TerminalBlock(props: TerminalBlockProps) { return <section className={props.className}><code>{props.command}</code>{props.cwd && <small>{props.cwd}</small>}<TextBlock text={props.output ?? props.labels.noOutput} maxLines={props.maxLines} copy={props.labels.copy} copied={props.labels.copied} /><small title={props.exitCode ? props.labels.exitCode(props.exitCode) : undefined}>{props.running ? props.labels.running : props.signal ? props.labels.signal(props.signal) : props.exitCode ? `exit=${props.exitCode}` : props.labels.done}</small></section>; }
export function WebBlock(props: WebBlockProps) { const link = (url: string, title?: string) => /^https?:\/\//i.test(url) ? <ExternalWebLink href={url}>{title || url}</ExternalWebLink> : <span>{title || url}</span>; return <section className={props.className}>{props.kind === 'search' ? <>{props.answer && <MarkdownText text={props.answer} labels={props.labels.markdown} />}{props.sources.map((source, i) => <div key={i}>{link(source.url, source.title)}{source.snippet && <p>{source.snippet}</p>}</div>)}</> : <>{link(props.url)} <span>{props.labels.http} {props.statusCode}</span></>}{props.truncated && <small>{props.labels.contentTruncated}</small>}</section>; }
export function JsonTree({ data, label, className, labels, expandTopLevel }: JsonTreeProps) {
  const node = (value: unknown, path: string, depth: number): ReactNode => value !== null && typeof value === 'object' ? <details key={path} open={depth === 0 && expandTopLevel}><summary aria-label={label}>{Array.isArray(value) ? `Array(${value.length})` : 'Object'}</summary>{Object.entries(value).map(([key, child]) => <div key={key} className="ai-json-node"><span>{key}: </span>{node(child, `${path}.${key}`, depth + 1)}</div>)}<Button size="sm" onClick={() => { void navigator.clipboard.writeText(JSON.stringify(value, null, 2)); }}>{labels.copyPrettyJson}</Button></details> : <span key={path}>{JSON.stringify(value)}</span>;
  return <div className={className} aria-label={label}>{node(data, '$', 0)}</div>;
}
type IconProps = SVGProps<SVGSVGElement> & { size?: number };
function icon(path: string) { return function Icon({ size = 16, ...props }: IconProps) { return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}><path d={path} /></svg>; }; }
export const IconPlusOutline16 = icon('M12 5v14M5 12h14');
export const IconCloseOutline16 = icon('M6 6l12 12M18 6 6 18');
export const IconChevronDownOutline14 = icon('m5 9 7 7 7-7');
export const IconWarningOutline16 = icon('M12 3 2 21h20L12 3Zm0 6v5m0 3v1');
export const IconPaperclipOutline16 = icon('m8 13 7-7a3 3 0 0 1 4 4l-9 9a5 5 0 0 1-7-7l9-9m-6 12 9-9');
export const IconSendOutline16 = icon('m3 3 19 9-19 9 4-9-4-9Zm4 9h15');
export const IconStopFill16 = icon('M5 5h14v14H5z');
export const IconCodeOutline16 = icon('m8 5-6 7 6 7m8-14 6 7-6 7M14 3l-4 18');
export const IconEditOutline16 = icon('m4 16 12-12 4 4L8 20H4v-4Z');
export const IconSearchOutline16 = icon('M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm5 12 6 6');
export const IconInspectOutline12 = IconSearchOutline16;
export const IconBrowseOutline16 = icon('M3 5h18v14H3zM3 9h18M7 7h.01M10 7h.01');
export const IconApiOutline14 = icon('M8 4 2 12l6 8m8-16 6 8-6 8M14 5l-4 14');
export const IconSparkle16 = icon('m12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3 3-7Z');
export const IconEnhanceOutline16 = IconSparkle16;
export const IconThinkOutline14 = icon('M8 17a7 7 0 1 1 8 0v3H8v-3Zm0 3h8M12 6v6');
