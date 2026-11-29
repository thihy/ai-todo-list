import React, { useEffect, useRef, useState } from 'react';
import { IconClose, IconDoc, IconDrawing, IconImport } from '@ai-todo/app-ui';
import type {
  DocumentImportFormat,
  DocumentImportOption,
  TaskFileEntry,
} from '@ai-todo/contracts';
import './file-dialog.css';

const DEFAULT_IMPORT_FORMATS: readonly DocumentImportFormat[] = [{
  id: 'markdown',
  label: 'Markdown',
  extensions: ['.md'],
  icon: 'document',
  mode: 'copy',
}];

export const ImportDocumentsDialog: React.FC<{
  todoId: string; onClose: () => void; onImported: (files: TaskFileEntry[]) => Promise<void>;
  formats?: readonly DocumentImportFormat[];
  importOptions?: readonly DocumentImportOption[];
}> = ({
  todoId,
  onClose,
  onImported,
  formats = DEFAULT_IMPORT_FORMATS,
  importOptions = [],
}) => {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [selectedOptions, setSelectedOptions] = useState<Record<string, boolean>>({});
  const allowedExtensions = formats.flatMap(format =>
    format.extensions.map(extension => extension.toLowerCase()));
  const convertedFormats = formats.filter(format => format.mode === 'convert');
  useEffect(() => { dialog.current?.showModal(); }, []);
  const importing = useRef(false);
  const run = async (files?: File[]): Promise<void> => {
    if (importing.current) return;
    setError(null);
    if (files && (!files.length || files.some(file =>
      !allowedExtensions.some(extension =>
        file.name.toLowerCase().endsWith(extension))))) {
      setError(`仅支持 ${allowedExtensions.join('、')} 文件。`);
      return;
    }
    importing.current = true;
    setBusy(true);
    try {
      const paths = files ? window.todoList.document.pathsForFiles(files) : undefined;
      if (paths?.some((path) => !path)) throw new Error('请拖入本地文件。');
      const hasOptions = Object.values(selectedOptions).some(Boolean);
      const result = hasOptions
        ? await window.todoList.document.import(todoId, paths, selectedOptions)
        : await window.todoList.document.import(todoId, paths);
      if (!result.ok) throw new Error(result.message ?? '导入失败');
      if (result.data.files.length) {
        await onImported(result.data.files);
        onClose();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      importing.current = false;
      setBusy(false);
    }
  };
  return <dialog ref={dialog} className="file-dialog" aria-labelledby="import-documents-title"
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget && !busy) {
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
    } }}>
    <header className="file-dialog__header">
      <div><h2 id="import-documents-title">导入文档</h2><p>把已有内容带到当前任务</p></div>
      <button className="file-dialog__close" type="button" disabled={busy} aria-label="关闭" onClick={onClose}><IconClose size={17} /></button>
    </header>
    <div className={`file-dialog__drop${dragging ? ' is-dragging' : ''}${busy ? ' is-busy' : ''}`} aria-busy={busy}
      onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setDragging(true); }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
      onDrop={(event) => { event.preventDefault(); event.stopPropagation(); setDragging(false); void run(Array.from(event.dataTransfer.files)); }}>
      <span className="file-dialog__upload-mark"><IconImport size={25} /></span>
      <strong>{dragging ? '松开即可导入' : '将文件拖到这里'}</strong>
      <span className="file-dialog__or">或从电脑中选择，支持多选</span>
      <button className="file-dialog__primary" type="button" disabled={busy} onClick={() => void run()}>{busy ? '正在导入…' : '选择本地文件'}</button>
    </div>
    <section className="file-dialog__formats" aria-label="支持的文件格式">
      {formats.map(format => {
        const Icon = format.icon === 'drawing' ? IconDrawing : IconDoc;
        return (
          <span key={format.id}>
            <Icon size={14} /> {format.label}{' '}
            <code>{format.extensions.join(' · ')}</code>
          </span>
        );
      })}
    </section>
    {importOptions.map(option => (
      <label className="file-dialog__option" key={option.id}>
        <input
          type="checkbox"
          checked={selectedOptions[option.id] === true}
          disabled={busy}
          onChange={event => {
            const checked = event.currentTarget.checked;
            setSelectedOptions(current => ({
              ...current,
              [option.id]: checked,
            }));
          }}
        />
        {option.label}
      </label>
    ))}
    {error && <p className="file-dialog__error" role="alert">{error}</p>}
    <footer className="file-dialog__footer">
      {convertedFormats.length
        ? `${convertedFormats.map(format => format.label).join('、')}会转换为任务内的文档。`
        : ''}
      同名自动编号，原文件保留。
    </footer>
  </dialog>;
};
