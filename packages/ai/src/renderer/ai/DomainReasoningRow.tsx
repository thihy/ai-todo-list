import React from 'react'
import { ReasoningRow } from './ui-chat/chat/ReasoningRow'
import { useThrottledVisualUpdate } from '../hooks/useThrottledVisualUpdate'
import { conversationT as t } from './conversation-locale'

export const DomainReasoningRow: React.FC<{ text: string; running: boolean }> = ({ text, running }) => {
  const throttled = useThrottledVisualUpdate(text)
  return <ReasoningRow text={running ? throttled : text} running={running} t={t} />
}
