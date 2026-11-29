import React from 'react';
import type { AIToolPresentationProps } from '@ai-todo/contracts';

const labels: Readonly<Record<string, string>> = {
  drawing_list: '查看绘图',
  drawing_draw: '绘制到画布',
  drawing_render: '查看绘图效果',
  drawing_delete: '删除绘图',
  drawing_setThumb: '更新绘图缩略图',
  mcp__drawing__get_current: '定位当前画布',
  mcp__drawing__list_drawings: '查看任务绘图',
  mcp__drawing__activate: '打开绘图画布',
  mcp__drawing__get_context: '读取实时画布',
  mcp__drawing__get_actions: '查看画布操作',
  mcp__drawing__read_elements: '读取画布元素',
  mcp__drawing__get_operation: '查询画布操作',
  mcp__drawing__render_snapshot: '查看画布截图',
  mcp__drawing__apply_operations: '修改当前绘图',
  mcp__drawing__restore_checkpoint: '恢复画布检查点',
  mcp__drawing__execute_action: '执行画布操作',
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object'
    ? value as Record<string, unknown>
    : {};
}

function summary(props: AIToolPresentationProps): string {
  if (props.state === 'running') return '正在执行';
  if (!props.ok) return '执行失败';
  const value = record(props.result);
  const meta = record(props.presentationMeta);
  if (props.toolName === 'drawing_draw') {
    return `${Number(value.elements ?? 0)} 个图形`;
  }
  if (props.toolName === 'drawing_list') {
    return `${Array.isArray(props.result) ? props.result.length : 0} 张绘图`;
  }
  const affected = value.affectedIds ?? meta.affectedIds;
  const saved = value.durable === true || meta.durable === true;
  return Array.isArray(affected) && affected.length
    ? `${saved ? '已保存 · ' : ''}${affected.length} 个元素`
    : '已完成';
}

function errorMessage(result: unknown): string | null {
  if (typeof result !== 'string') return null;
  const raw = result.startsWith('Error: ') ? result.slice(7) : result;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed.error === 'string' && parsed.error.trim()) {
      return parsed.error;
    }
  } catch {
    // Plain-text MCP errors are shown without a JSON wrapper.
  }
  return raw.trim() || null;
}

function imageSource(props: AIToolPresentationProps): string | null {
  for (const value of [props.presentationMeta, props.result]) {
    const candidate = record(value);
    for (const key of ['imageUrl', 'dataUrl', 'url']) {
      if (typeof candidate[key] === 'string' && candidate[key]) {
        return candidate[key] as string;
      }
    }
  }
  return null;
}

export const DrawingToolPresentation:
React.FC<AIToolPresentationProps> = props => {
  const source = imageSource(props);
  return (
    <div
      className="drawing-tool-presentation"
      data-tool={props.toolName}
      style={{
        border: '1px solid var(--border-default)',
        borderRadius: 8,
        padding: 10,
        background: 'var(--bg-surface)',
      }}
    >
      <strong>{labels[props.toolName] ?? '绘图工具'}</strong>
      <span style={{ color: 'var(--fg-secondary)', marginInlineStart: 8 }}>
        {props.ok ? summary(props) : errorMessage(props.result) ?? '执行失败'}
      </span>
      {source && (
        <img
          src={source}
          alt="绘图工具结果"
          style={{ display: 'block', maxWidth: '100%', marginTop: 8 }}
        />
      )}
    </div>
  );
};
