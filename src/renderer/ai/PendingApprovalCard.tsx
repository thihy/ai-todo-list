import { Modal, Button, IconCodeOutline16, IconWarningOutline16 } from '../components/ai-ui';
import { parseToolArgs, presentToolCall } from '../../shared/tool-presentation';

interface PendingApprovalCardProps {
  toolName: string;
  reason: string;
  conversationId?: string;
  reqId: string;
  preview?: string;
  expiresAtMs?: number;
  onAllow: () => void;
  onReject: () => void;
}

/** Approval is bound to this pending request, never to a whole tool. */
export function PendingApprovalCard({ toolName, reason, preview, expiresAtMs, onAllow, onReject }: PendingApprovalCardProps) {
  const shell = ['pwsh', 'powershell', 'bash'].includes(toolName);
  const title = presentToolCall(toolName || '操作', null).title;
  const parsed = parseToolArgs(preview) as { command?: unknown; workingDirectory?: unknown; description?: unknown } | null;
  const command = shell && typeof parsed?.command === 'string' ? parsed.command : null;
  const cwd = shell && typeof parsed?.workingDirectory === 'string' ? parsed.workingDirectory : null;
  const description = command && typeof parsed?.description === 'string' ? parsed.description : null;
  const parameters = command && parsed
    ? Object.entries(parsed).filter(([key]) => !['command', 'workingDirectory', 'description'].includes(key))
    : [];
  const expiry = expiresAtMs ? new Date(expiresAtMs).toLocaleTimeString(undefined, { hour12: false }) : null;
  const Glyph = shell ? IconCodeOutline16 : IconWarningOutline16;
  return (
    <Modal open headless dismissOnBackdrop={false} title={`授权 · ${title}`} onClose={onReject}
      className="aipane__approval-modal"
      footer={
        <div className="aipane__approval-actions">
          <span>授权仅对本次操作有效</span>
          <Button variant="outline" onClick={onReject}>不允许</Button>
          <Button variant="primary" onClick={onAllow}>本次允许</Button>
        </div>
      }
    >
      <div className="aipane__approval-header">
        <span className="aipane__approval-icon"><Glyph size={20} /></span>
        <div>
          <div className="aipane__approval-kicker">等待授权{expiry ? ` · ${expiry} 到期` : ''}</div>
          <h2>{title}</h2>
          {description && <p className="aipane__approval-purpose">{description}</p>}
        </div>
      </div>
      {reason && <div className="aipane__approval-reason"><strong>为何需要确认</strong><p>{reason}</p></div>}
      {cwd && <div className="aipane__approval-cwd"><strong>工作目录</strong><code>{cwd}</code></div>}
      {(command || preview) && (
        <div className="aipane__approval-preview">
          <strong>{command ? '待执行命令' : '本次操作详情'}</strong>
          <pre tabIndex={0}>{command ?? preview}</pre>
        </div>
      )}
      {parameters.length > 0 && (
        <div className="aipane__approval-preview">
          <strong>附加参数</strong>
          <pre tabIndex={0}>{JSON.stringify(Object.fromEntries(parameters), null, 2)}</pre>
        </div>
      )}
    </Modal>
  );
}
