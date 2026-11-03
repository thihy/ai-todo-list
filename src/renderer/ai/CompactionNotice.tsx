import type { AICompactionNotice } from '../../shared/ai-compaction';
import { IconHistory } from '../components/icons';

export function CompactionNotice({ notice }: { notice: AICompactionNotice }) {
  const label = notice.phase === 'start' ? '开始压缩上下文'
    : notice.outcome === 'failed' ? '压缩失败，保留原上下文'
    : notice.outcome === 'cancelled' ? '压缩已取消'
    : notice.outcome === 'skipped' ? '压缩未执行' : '压缩结束';
  const elapsed = notice.phase === 'end' && notice.startedAt != null ? Math.max(0, notice.at - notice.startedAt) / 1000 : undefined;
  return <div className="ai-compaction-notice" data-compaction-phase={notice.phase} data-compaction-id={notice.id} title={notice.message}>
    <IconHistory size={14} />
    <time dateTime={new Date(notice.at).toISOString()}>{new Date(notice.at).toLocaleTimeString('zh-CN', { hour12: false })}</time>
    <span>{label}</span>
    {elapsed != null && <span className="ai-compaction-notice__duration">· 耗时 {elapsed < 10 ? elapsed.toFixed(1) : Math.round(elapsed)} 秒</span>}
  </div>;
}
