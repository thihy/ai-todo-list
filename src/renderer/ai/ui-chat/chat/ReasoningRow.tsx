/** Assistant reasoning disclosure, independent of Tool-call presentation. */
import { useLayoutEffect, useRef, useState } from 'react'
import { IconThinkOutline14 } from '../../../components/ai-ui'
import { IconChevronDown, IconChevronRight } from '../../../components/icons'
import type { ChatViewSlotProps } from '../contract/slots'
import a11yCss from './accessibility.module.css'
import css from './ReasoningRow.module.css'

function latestLine(text: string): string {
  const visible = text.trimEnd()
  const newline = visible.lastIndexOf('\n')
  return newline === -1 ? visible : visible.slice(newline + 1)
}

/**
 * Render one assistant reasoning block as the Think disclosure row. The
 * collapsed summary omits double-asterisk markers; expanded content preserves
 * the complete text.
 * @param props.text - complete or streaming reasoning text.
 * @param props.running - whether this block is the streaming tail.
 * @param props.t - conversation locale seat for the running status.
 * @returns the reasoning disclosure.
 */
export function ReasoningRow({ text, running, t }: { text: string; running: boolean; t: ChatViewSlotProps['t'] }) {
  const [expanded, setExpanded] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  // Keep the latest tail even when reasoning ends; do not jump back to the
  // fixed beginning of the block as soon as a tool or final text starts.
  const summary = latestLine(text).replaceAll('**', '')
  useLayoutEffect(() => {
    const body = bodyRef.current
    if (expanded && body) body.scrollTop = body.scrollHeight
  }, [expanded, text])

  return (
    <div
      className={css.root}
      data-variant="think"
      data-state={running ? 'running' : 'ok'}
      data-expanded={expanded || undefined}
    >
      {running && <span className={a11yCss.visuallyHidden}>{t('row.running')}</span>}
      <button type="button" className={css.row} aria-label={t(running ? 'message.thinking' : 'message.think')} aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
        <span className={css.leading}><IconThinkOutline14 size={14} /></span>
        <span className={css.title}>{t(running ? 'message.thinking' : 'message.think')}</span>
        {!expanded && <>
            <span className={css.separator} aria-hidden />
            <span className={css.summary} data-follow-end>
              <span className={css.summaryText} data-live-preview={running || undefined}>{summary}</span>
            </span>
        </>}
        <span className={css.chevron} aria-hidden="true">{expanded ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}</span>
      </button>
      {expanded && <div ref={bodyRef} className={css.thinkBody} role="region" aria-label={t('message.think')} tabIndex={0}>{text}</div>}
    </div>
  )
}
