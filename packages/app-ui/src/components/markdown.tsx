import { memo, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { fromMarkdown, type Options as FromMarkdownOptions } from 'mdast-util-from-markdown';
import { gfm } from 'micromark-extension-gfm';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { math } from 'micromark-extension-math';
import { mathFromMarkdown } from 'mdast-util-math';
import { codeToHtml } from 'shiki';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { ExternalWebLink } from './ExternalWebLink.js';

export interface MarkdownCodeLabels {
  copyLabel: string;
  copiedLabel: string;
}

export interface MarkdownLabels {
  code: MarkdownCodeLabels;
  footnotes: string;
}

export interface MarkdownPathImages {
  resolve(value: string): string | undefined;
}

export interface MarkdownFileMentions {
  resolve(value: string):
    | {
        open: () => void;
        label: string;
        title: string;
      }
    | undefined;
}

export interface MarkdownOutlineItem {
  id: string;
  text: string;
  depth: number;
  line: number;
}

const defaults: MarkdownLabels = {
  code: { copyLabel: '复制', copiedLabel: '已复制' },
  footnotes: '脚注',
};

const markdownSyntaxOptions: FromMarkdownOptions = {
  extensions: [gfm(), math()],
  mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()],
};

export function CodeBlock({
  code,
  lang,
  copyLabel = '复制',
  copiedLabel = '已复制',
  className,
}: {
  code: string;
  lang?: string;
  copyLabel?: string;
  copiedLabel?: string;
  className?: string;
}) {
  const [html, setHtml] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let current = true;
    setHtml('');
    void codeToHtml(code, {
      lang: lang || 'text',
      themes: { light: 'github-light', dark: 'github-dark' },
    })
      .then((value) => {
        if (current) setHtml(value);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [code, lang]);
  useEffect(() => {
    if (!copied) return;
    const timeout = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timeout);
  }, [copied]);
  return (
    <div className={`ai-code ${className ?? ''}`}>
      <div className="ai-code__toolbar">
        <span>{lang}</span>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(code).then(() => setCopied(true));
          }}
        >
          {copied ? copiedLabel : copyLabel}
        </button>
      </div>
      {html ? (
        <div dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre>
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}

function MermaidBlock({ code }: { code: string }) {
  const rawId = useId();
  const [svg, setSvg] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setSvg('');
    setError(null);
    void (async () => {
      try {
        const mermaid = (await import('mermaid')).default;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          fontFamily: 'inherit',
        });
        const rendered = await mermaid.render(
          `ai-mermaid-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`,
          code,
        );
        if (!cancelled) setSvg(rendered.svg);
      } catch (renderError) {
        if (!cancelled) {
          setError(renderError instanceof Error
            ? renderError.message
            : String(renderError));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, rawId]);

  if (error) {
    return (
      <div className="ai-mermaid ai-mermaid--error">
        <CodeBlock code={code} lang="mermaid" />
        <small>{error}</small>
      </div>
    );
  }
  return (
    <>
      <div
        className="ai-mermaid ai-mermaid--openable"
        onClick={() => { if (svg) setOpen(true); }}
        role="button"
        tabIndex={0}
        onKeyDown={event => { if (svg && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); setOpen(true); } }}
      >
        {svg
          ? <div dangerouslySetInnerHTML={{ __html: svg }} />
          : <pre><code>{code}</code></pre>}
      </div>
      {open && svg ? <MermaidLightbox svg={svg} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function MermaidLightbox({ svg, onClose }: { svg: string; onClose: () => void }) {
  const [zoom, setZoom] = useState(1);
  const overlayRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      setZoom(current => Math.min(8, Math.max(1, current * (event.deltaY < 0 ? 1.2 : 1 / 1.2))));
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    overlay.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeyDown);
    return () => {
      overlay.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  return createPortal(
    <div ref={overlayRef} className="ai-mermaid-lightbox" onClick={onClose}>
      <div
        ref={bodyRef}
        className="ai-mermaid-lightbox__body"
        style={{ ['--ai-mermaid-zoom']: zoom } as CSSProperties}
        onClick={event => event.stopPropagation()}
        onDoubleClick={() => setZoom(1)}
        onPointerDown={event => {
          drag.current = { x: event.clientX, y: event.clientY, left: bodyRef.current!.scrollLeft, top: bodyRef.current!.scrollTop };
          bodyRef.current!.setPointerCapture(event.pointerId);
        }}
        onPointerMove={event => {
          if (!drag.current) return;
          bodyRef.current!.scrollLeft = drag.current.left - (event.clientX - drag.current.x);
          bodyRef.current!.scrollTop = drag.current.top - (event.clientY - drag.current.y);
        }}
        onPointerUp={() => { drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }}
      >
        <div dangerouslySetInnerHTML={{ __html: svg }} />
      </div>
      <button type="button" className="ai-mermaid-lightbox__close" onClick={onClose}>×</button>
    </div>,
    document.body,
  );
}

interface MarkdownNode {
  type: string;
  value?: string;
  children?: MarkdownNode[];
  depth?: number;
  lang?: string;
  url?: string;
  title?: string;
  alt?: string;
  identifier?: string;
  ordered?: boolean;
  start?: number;
  checked?: boolean | null;
  align?: Array<'left' | 'right' | 'center' | null>;
  id?: string;
  position?: {
    start?: { offset?: number; line?: number };
  };
}

function headingText(node: MarkdownNode): string {
  if (node.type === 'text' || node.type === 'inlineCode') return node.value ?? '';
  return (node.children ?? []).map(headingText).join('');
}

export function extractMarkdownOutline(
  text: string,
  idPrefix = 'md-heading',
): MarkdownOutlineItem[] {
  const tree = fromMarkdown(text, markdownSyntaxOptions) as unknown as MarkdownNode;
  const headings: MarkdownNode[] = [];
  const collect = (node: MarkdownNode): void => {
    if (node.type === 'heading') headings.push(node);
    node.children?.forEach(collect);
  };
  collect(tree);
  return headings.map((node, index) => ({
    id: `${idPrefix}-${index}`,
    text: headingText(node).trim() || '(未命名标题)',
    depth: node.depth ?? 1,
    line: node.position?.start?.line ?? 1,
  }));
}

function MathText({ value, display }: { value: string; display: boolean }) {
  const html = useMemo(
    () =>
      katex.renderToString(value, {
        displayMode: display,
        throwOnError: false,
        trust: false,
        strict: 'ignore',
        maxExpand: 1000,
      }),
    [value, display],
  );
  return (
    <span
      className={display ? 'ai-math-block' : 'ai-math'}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

export const MarkdownText = memo(function MarkdownText({
  text,
  labels = defaults,
  fileMentions,
  pathImages,
  onTaskToggle,
  headingAnchorPrefix,
}: {
  text: string;
  streaming?: boolean;
  labels?: MarkdownLabels;
  fileMentions?: MarkdownFileMentions;
  pathImages?: MarkdownPathImages;
  onTaskToggle?: (item: { checked: boolean; sourceOffset: number }) => void;
  headingAnchorPrefix?: string;
}) {
  const tree = useMemo(
    () =>
      fromMarkdown(text, markdownSyntaxOptions) as unknown as MarkdownNode,
    [text],
  );
  const definitions = new Map<string, MarkdownNode>();
  const footnotes = new Map<string, MarkdownNode>();
  const collect = (node: MarkdownNode) => {
    if (node.identifier) {
      if (node.type === 'definition') definitions.set(node.identifier.toUpperCase(), node);
      if (node.type === 'footnoteDefinition') footnotes.set(node.identifier.toUpperCase(), node);
    }
    node.children?.forEach(collect);
  };
  collect(tree);
  let headingIndex = 0;
  const assignHeadingIds = (node: MarkdownNode): void => {
    if (headingAnchorPrefix && node.type === 'heading') {
      node.id = `${headingAnchorPrefix}-${headingIndex++}`;
    }
    node.children?.forEach(assignHeadingIds);
  };
  assignHeadingIds(tree);
  const safeLink = (url: string) => /^(https?:\/\/|mailto:)/i.test(url);
  const render = (node: MarkdownNode, key: string): ReactNode => {
    const children = node.children?.map((child, index) => render(child, `${key}-${index}`));
    const value = node.value ?? '';
    switch (node.type) {
      case 'root':
        return children;
      case 'text':
        return value;
      case 'paragraph':
        return <p key={key}>{children}</p>;
      case 'heading': {
        const Tag = `h${Math.min(6, Math.max(1, node.depth ?? 1))}` as 'h1';
        return <Tag key={key} id={node.id}>{children}</Tag>;
      }
      case 'strong':
        return <strong key={key}>{children}</strong>;
      case 'emphasis':
        return <em key={key}>{children}</em>;
      case 'delete':
        return <del key={key}>{children}</del>;
      case 'blockquote':
        return <blockquote key={key}>{children}</blockquote>;
      case 'break':
        return <br key={key} />;
      case 'thematicBreak':
        return <hr key={key} />;
      case 'html':
        return <span key={key}>{value}</span>;
      case 'code':
        return node.lang === 'math' ? (
          <MathText key={key} value={value} display />
        ) : node.lang?.toLowerCase() === 'mermaid' ? (
          <MermaidBlock key={key} code={value} />
        ) : (
          <CodeBlock key={key} code={value} lang={node.lang} {...labels.code} />
        );
      case 'inlineCode': {
        const mention = fileMentions?.resolve(value);
        return mention ? (
          <button key={key} type="button" title={mention.title} onClick={mention.open}>
            <code>{mention.label}</code>
          </button>
        ) : (
          <code key={key}>{value}</code>
        );
      }
      case 'math':
      case 'inlineMath':
        return <MathText key={key} value={value} display={node.type === 'math'} />;
      case 'link':
      case 'linkReference': {
        const target =
          node.type === 'link'
            ? node
            : definitions.get(node.identifier?.toUpperCase() ?? '');
        if (!target?.url || !safeLink(target.url)) return <span key={key}>{children}</span>;
        return /^https?:\/\//i.test(target.url) ? (
          <ExternalWebLink key={key} href={target.url} title={target.title}>
            {children}
          </ExternalWebLink>
        ) : (
          <a key={key} href={target.url} title={target.title} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        );
      }
      case 'image':
      case 'imageReference': {
        const target =
          node.type === 'image'
            ? node
            : definitions.get(node.identifier?.toUpperCase() ?? '');
        const url = target?.url ?? '';
        const resolved = pathImages?.resolve(url) ?? url;
        return /^(https?:\/\/|blob:|data:image\/(?:png|jpeg|gif|webp);base64,)/i.test(
          resolved,
        ) ? (
          <img
            key={key}
            src={resolved}
            alt={node.alt ?? ''}
            title={target?.title}
            loading="lazy"
          />
        ) : (
          <span key={key}>{node.alt}</span>
        );
      }
      case 'list':
        return node.ordered ? (
          <ol key={key} start={node.start}>
            {children}
          </ol>
        ) : (
          <ul
            key={key}
            className={(node.children ?? []).some(child => child.checked != null) ? 'ai-task-list' : undefined}
          >
            {children}
          </ul>
        );
      case 'listItem':
        return (
          <li key={key} className={node.checked != null ? 'markdown-task-item' : undefined}>
            {node.checked != null && (
              <input
                type="checkbox"
                checked={node.checked}
                disabled={!onTaskToggle}
                onChange={onTaskToggle ? () => onTaskToggle({
                  checked: !node.checked,
                  sourceOffset: node.position?.start?.offset ?? -1,
                }) : undefined}
              />
            )}
            {children}
          </li>
        );
      case 'table': {
        const rows = node.children ?? [];
        return (
          <div key={key} className="ai-table">
            <table>
              <thead>
                <tr>
                  {rows[0]?.children?.map((cell, index) => (
                    <th key={index} style={{ textAlign: node.align?.[index] ?? undefined }}>
                      {cell.children?.map((child, childIndex) =>
                        render(child, `${key}-h-${index}-${childIndex}`),
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(1).map((row, index) => (
                  <tr key={index}>
                    {row.children?.map((cell, cellIndex) => (
                      <td key={cellIndex} style={{ textAlign: node.align?.[cellIndex] ?? undefined }}>
                        {cell.children?.map((child, childIndex) =>
                          render(child, `${key}-c-${index}-${cellIndex}-${childIndex}`),
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      case 'footnoteReference':
        return (
          <sup key={key}>
            <a href={`#ai-footnote-${node.identifier}`}>[{node.identifier}]</a>
          </sup>
        );
      case 'definition':
      case 'footnoteDefinition':
        return null;
      default:
        return <span key={key}>{children ?? value}</span>;
    }
  };
  return (
    <div className="ai-markdown">
      {render(tree, 'root')}
      {footnotes.size > 0 && (
        <section aria-label={labels.footnotes}>
          <hr />
          <ol>
            {[...footnotes].map(([id, node]) => (
              <li key={id} id={`ai-footnote-${node.identifier}`}>
                {node.children?.map((child, index) => render(child, `footnote-${id}-${index}`))}
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
});

export function JsonBlock({
  payload,
  label,
}: {
  payload: unknown;
  label?: string;
  truncatedLabel?: (total: number) => string;
  streaming?: boolean;
  labels?: MarkdownLabels;
}) {
  return (
    <section aria-label={label}>
      <CodeBlock
        code={typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2)}
        lang="json"
      />
    </section>
  );
}
