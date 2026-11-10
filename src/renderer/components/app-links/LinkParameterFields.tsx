import React, { useRef, useState } from 'react';
import { validateLinkParameterDefinition, type LinkParameter } from '../../../shared/app-links';

export function LinkParameterInput({
  param,
  value,
  onChange,
  autoFocus,
}: {
  param: LinkParameter;
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
}): React.ReactElement {
  const label = param.label || param.key;
  if (param.type === 'enum')
    return (
      <select
        aria-label={label}
        autoFocus={autoFocus}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">请选择</option>
        {param.options?.map((option, index) => (
          <option key={index} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    );
  if (param.type === 'array') {
    let items: string[] = [];
    try {
      const parsed: unknown = JSON.parse(value || '[]');
      if (Array.isArray(parsed) && parsed.every((item) => typeof item === 'string')) items = parsed;
    } catch {
      /* An invalid configured default is reported by template validation. */
    }
    return (
      <div className="al-array-field">
        {items.map((item, index) => (
          <div className="al-actions" key={index}>
            <input
              aria-label={`${label} 第 ${index + 1} 项`}
              value={item}
              onChange={(event) =>
                onChange(
                  JSON.stringify(
                    items.map((entry, i) => (i === index ? event.target.value : entry)),
                  ),
                )
              }
            />
            <button
              type="button"
              className="al-button"
              aria-label={`删除${label}第 ${index + 1} 项`}
              onClick={() => onChange(JSON.stringify(items.filter((_, i) => i !== index)))}
            >
              移除
            </button>
          </div>
        ))}
        <button
          type="button"
          className="al-button"
          disabled={items.length >= (param.maxItems ?? 100)}
          onClick={() => onChange(JSON.stringify([...items, '']))}
        >
          添加一项
        </button>
      </div>
    );
  }
  return (
    <input
      autoFocus={autoFocus}
      aria-label={label}
      value={value}
      inputMode={param.type === 'number' ? 'decimal' : undefined}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

export function LinkParameterConstraints({
  param: original,
  onChange,
}: {
  param: LinkParameter;
  onChange: (patch: Partial<LinkParameter>) => void;
}): React.ReactElement | null {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<Partial<LinkParameter>>({});
  if (!['text', 'array', 'enum'].includes(original.type)) return <span />;
  const param = { ...original, ...draft };
  const patch = (change: Partial<LinkParameter>) =>
    setDraft((current) => ({ ...current, ...change }));
  const label = original.label || original.key;
  const configured = !!(
    original.pattern ||
    original.options?.length ||
    original.minItems != null ||
    original.maxItems != null
  );
  const options = param.options ?? [];
  let error = '';
  try {
    validateLinkParameterDefinition(param);
  } catch (cause) {
    if (cause instanceof Error) error = cause.message;
  }
  return (
    <div className="al-parameter-constraints">
      <button
        type="button"
        className={`al-button${configured ? ' al-constraint-set' : ''}`}
        aria-haspopup="dialog"
        aria-label={`约束 · ${label}`}
        onClick={() => {
          setDraft({});
          dialog.current?.showModal();
        }}
      >
        {configured ? '已设约束' : '设置'}
      </button>
      <dialog
        ref={dialog}
        className="al-editor-dialog al-constraint-dialog"
        aria-label={`参数约束 · ${label}`}
        onKeyDown={(event) => event.stopPropagation()}
        onCancel={(event) => {
          event.stopPropagation();
        }}
      >
        <header className="link-settings-dialog__header">
          <h2>参数约束 · {label}</h2>
        </header>
        <div className="al-constraint-dialog__body">
          {param.type === 'text' && (
            <div className="al-sample-fields">
              <label className="al-field">
                Pattern
                <input
                  value={param.pattern ?? ''}
                  maxLength={256}
                  onChange={(event) => patch({ pattern: event.target.value || undefined })}
                />
              </label>
              <label className="al-field">
                校验失败提示
                <input
                  value={param.patternMessage ?? ''}
                  maxLength={160}
                  onChange={(event) => patch({ patternMessage: event.target.value || undefined })}
                />
              </label>
            </div>
          )}
          {param.type === 'array' && (
            <div className="al-sample-fields">
              <label className="al-field">
                最少项数
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={param.minItems ?? ''}
                  onChange={(event) =>
                    patch({
                      minItems: event.target.value === '' ? undefined : event.target.valueAsNumber,
                    })
                  }
                />
              </label>
              <label className="al-field">
                最多项数
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={param.maxItems ?? ''}
                  onChange={(event) =>
                    patch({
                      maxItems: event.target.value === '' ? undefined : event.target.valueAsNumber,
                    })
                  }
                />
              </label>
            </div>
          )}
          {param.type === 'enum' && (
            <div className="al-array-field">
              {options.map((option, index) => (
                <div className="al-actions" key={index}>
                  <input
                    aria-label={`枚举项 ${index + 1} 显示名称`}
                    placeholder="显示名称"
                    value={option.label}
                    onChange={(event) =>
                      patch({
                        options: options.map((item, i) =>
                          i === index ? { ...item, label: event.target.value } : item,
                        ),
                      })
                    }
                  />
                  <input
                    aria-label={`枚举项 ${index + 1} 实际值`}
                    placeholder="实际值"
                    value={option.value}
                    onChange={(event) =>
                      patch({
                        options: options.map((item, i) =>
                          i === index ? { ...item, value: event.target.value } : item,
                        ),
                      })
                    }
                  />
                  <button
                    type="button"
                    className="al-button"
                    onClick={() => patch({ options: options.filter((_, i) => i !== index) })}
                  >
                    移除
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="al-button"
                disabled={options.length >= 100}
                onClick={() => patch({ options: [...options, { label: '', value: '' }] })}
              >
                新增枚举项
              </button>
            </div>
          )}
          {error && (
            <p className="al-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <footer className="al-editor-dialog__footer">
          <button type="button" className="al-button" onClick={() => dialog.current?.close()}>
            取消
          </button>
          <button
            type="button"
            className="al-button al-button--primary"
            disabled={!!error}
            onClick={() => {
              onChange(draft);
              dialog.current?.close();
            }}
          >
            完成
          </button>
        </footer>
      </dialog>
    </div>
  );
}
