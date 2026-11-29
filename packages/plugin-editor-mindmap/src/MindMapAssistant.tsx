import { useState } from 'react';
import type { MindMapAssistantMode, MindMapProposal, MindMapSuggestion } from '@ai-todo/contracts';
import { IconClose } from '@ai-todo/app-ui';

function Branches({ branches }: { branches: MindMapSuggestion[] }) {
  return <ul>{branches.map((branch, index) => <li key={index}>{branch.title}
    {branch.children.length > 0 && <Branches branches={branch.children} />}
  </li>)}</ul>;
}

export function MindMapAssistant({ title, initialPreview, suggest, apply, close }: {
  title: string;
  initialPreview?: { proposal: MindMapProposal; changes: string[] };
  suggest: (instruction: string, mode: MindMapAssistantMode) => Promise<{ proposal: MindMapProposal; changes: string[] }>;
  apply: (proposal: MindMapProposal) => void;
  close: () => void;
}) {
  const [instruction, setInstruction] = useState('');
  const [mode, setMode] = useState<MindMapAssistantMode>(initialPreview?.proposal.kind ?? 'expand');
  const [preview, setPreview] = useState(initialPreview);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function generate() {
    if (busy || !instruction.trim()) return;
    setBusy(true);
    setError('');
    setPreview(undefined);
    try {
      setPreview(await suggest(instruction.trim(), mode));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'AI 生成失败，请重试。');
    } finally {
      setBusy(false);
    }
  }
  return <form className="mind-map-element-form mind-map-topic-details mind-map-assistant" aria-label="AI 导图助手"
    onSubmit={event => { event.preventDefault(); void generate(); }}>
    <header className="mind-map-topic-panel__header">
      <strong title={title}>{mode === 'appearance' ? '整图样式' : title}</strong>
      <button type="button" className="md-editor__tb-btn" aria-label="关闭 AI 导图助手" onClick={close}><IconClose size={14} /></button>
    </header>
    <label>操作<select aria-label="操作" value={mode} disabled={busy} onChange={event => {
      setMode(event.currentTarget.value as MindMapAssistantMode);
      setPreview(undefined);
      setError('');
    }}>
      <option value="expand">扩展子主题</option>
      <option value="edit">优化已有主题</option>
      <option value="appearance">优化整图样式</option>
    </select></label>
    <label>生成要求<textarea autoFocus rows={3} maxLength={1500} value={instruction} disabled={busy}
      placeholder="例如，补充验收步骤和常见风险"
      onChange={event => { setInstruction(event.currentTarget.value); setPreview(undefined); }} /></label>
    {preview && <div className="mind-map-assistant__preview" role="region"
      aria-label={preview.proposal.kind === 'expand' ? '子主题预览' : '修改预览'}>
      {preview.proposal.kind === 'expand' ? <Branches branches={preview.proposal.branches} /> :
        <ul>{preview.changes.map((change, index) => <li key={index}>{change}</li>)}</ul>}
      {preview.proposal.kind === 'appearance' && <p>{preview.proposal.appearance.reason}</p>}
    </div>}
    {error && <div role="alert">{error}</div>}
    <footer className="mind-map-assistant__actions">
      <button type="submit" className="md-editor__tb-btn" disabled={busy || !instruction.trim()}>{busy ? '正在生成…' :
        mode === 'expand' ? '生成子主题' : '生成修改建议'}</button>
      <button type="button" className="md-editor__tb-btn" disabled={busy || !preview} onClick={() => {
        if (!preview) return;
        try { apply(preview.proposal); } catch (cause) {
          setError(cause instanceof Error ? cause.message : '无法应用建议。');
        }
      }}>{mode === 'expand' ? '添加到导图' : '应用修改'}</button>
    </footer>
  </form>;
}
