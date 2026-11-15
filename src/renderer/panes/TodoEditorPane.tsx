// TodoEditorPane — TODO detail surface. Stacked sub-section layout:
//
//   ┌──────────────────────────────────────────────────────────────┐
//   │ 基本信息                                                   │
//   │   [title (read/dbl-click edit)] [status pill]               │
//   │   [priority] [due] [tags] [created …]                       │
//   │   [progress bar]                                            │
//   │   [drawing strip]                                           │
//   ├─ 子任务 ─────────────────────────────────────────────────────┤
//   │   subtask list + inline create row (todo.create({parentId}))│
//   ├─ 链接 ──────────────────────────────────────────────────────┤
//   │   link docs (open / remove) + 添加链接                       │
//   ├─ 文档 ──────────────────────────────────────────────────────┤
//   │   DocumentsView (progress / note_md / drawing / attachment) │
//   ├─ 动态 ──────────────────────────────────────────────────────┤
//   │   progress log timeline + entry                             │
//   └──────────────────────────────────────────────────────────────┘
//
// Summary chrome is "read-first": title shows as a heading (double-click to
// edit, click-to-copy), status is an inline pill right after the name,
// priority is a single flag button + popover, due date is a read chip with
// relative/absolute/overdue phrasing. The pane scrolls as one column of
// titled sections so each facet of the task (identity, links, documents,
// activity) has its own addressable region.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTodo, useLinks, useAttachments } from '../hooks/useTodoListApi';
import { useFocusSync } from '../hooks/useFocusSync';
import { AddLinkDialog, type LinkDraft } from '../components/AddLinkDialog';
import { AppInstanceRow } from '../components/app-links/AppInstanceRow';
import { LinkMenuPopup } from '../components/app-links/LinkMenuPopup';
import { AppLinkIcon } from '../components/app-links/AppLinkUI';
import { DocumentsView } from '../components/DocumentsView';
import { InlineTitle } from '../components/InlineTitle';
import { PriorityPicker } from '../components/PriorityPicker';
import { TagInput } from '../components/TagInput';
import { DatePicker } from '../components/DatePicker';
import { StatusSelect } from '../components/StatusSelect';
import { ProgressInline, ProgressTimeline } from '../components/ProgressView';
import { TaskMetadataEditor } from '../components/TaskMetadataEditor';
import TodayGlyph from '../components/TodayGlyph';
import { todayDateKey } from '../components/PlanGuideModal';
import { IconAttach, IconCopy, IconExternal, IconFolder, IconLink, IconMore, IconPencil, IconPlus, IconTrash } from '../components/icons';
import type { InboxAttachment, Priority, TodoLink, TodoStatus } from '../../shared/todo-types';

/** 链接 section — 任务收藏的链接，放在自己的区域里(和「文档」工作区分开，
 *  那边放的是用户创作的内容)。
 *
 *  链接不是文档：它没有文件，吃不了「文件名 = 标签」那套规则，所以住在
 *  自己的 todo_links 表里(schema v21)，直接查库即可。 */
const LinksView: React.FC<{ todoId: string }> = ({ todoId }) => {
  const { links, refresh } = useLinks(todoId);
  const [adding, setAdding] = useState(false);

  const save = useCallback(
    async (vals: LinkDraft): Promise<void> => {
      // Fall back to the hostname when no title was given/fetched so the row
      // always has something readable.
      let title = vals.title;
      if (!title && !vals.directAppLink) {
        try {
          const parsed = new URL(vals.url);
          title = /^https?:$/.test(parsed.protocol) ? parsed.hostname : vals.url;
        } catch {
          title = vals.url;
        }
      }
      const res = await window.todoList.link.add({
        todoId,
        title,
        url: vals.url,
        description: vals.description || null,
        appLink: vals.appLink,
        directAppLink: vals.directAppLink,
      });
      if (!res.ok) throw new Error(res.message ?? '添加链接失败');
      await refresh();
      setAdding(false);
    },
    [todoId, refresh],
  );

  return (
    <div className="links-view">
      <ul className="links-view__list">
        {!links.length && <li className="links-view__empty">暂无链接</li>}
        {links.map((l) => (
          l.appLink ? <AppInstanceRow key={l.id} link={l} onChanged={refresh} /> : <LinkRow key={l.id} link={l} onChanged={refresh} />
        ))}
      </ul>
      <button
        type="button"
        className="links-view__add"
        onClick={() => setAdding(true)}
        title="添加链接"
        aria-label="添加链接"
      >
        <IconPlus size={14} />
      </button>
      {adding && <AddLinkDialog onCancel={() => setAdding(false)} onSave={save} />}
    </div>
  );
};

const LinkRow: React.FC<{ link: TodoLink; onChanged: () => Promise<void> }> = ({ link, onChanged }) => {
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const menuAnchor = useRef<HTMLDivElement>(null);
  const isLocal = /^file:/i.test(link.url);
  const isWeb = /^https?:/i.test(link.url) && !link.directAppLink;
  const isApplication = !isLocal && !/^https?:/i.test(link.url);
  const run = async (action: () => Promise<unknown>) => {
    setMenu(false);
    try { await action(); }
    catch (cause) { window.alert(cause instanceof Error ? cause.message : '链接操作失败'); }
  };
  const open = async (action: 'open' | 'reveal' = 'open') => {
    const response = isLocal ? await window.todoList.link.openLocal(link.id, action) : await window.todoList.link.openApp(link.id);
    if (!response.ok) throw Error(response.message ?? '打开失败');
  };
  return (
  <li
    className="links-view__item"
    title={link.url}
  >
    <div className="links-view__main">
      {link.directAppLink ? <AppLinkIcon value={link.directAppLink.icon} size={16} /> : <IconLink size={14} />}
      {isApplication ? <button type="button" className="links-view__url links-view__app-action" onClick={() => void run(open)}>
        {link.title || link.url}
      </button> : <a className="links-view__url" href={link.url ?? '#'} target="_blank" rel="noreferrer" title={link.url ?? ''}
        onClick={(event) => { if (isLocal) {
          event.preventDefault();
          void run(open);
        } }}>
        {link.title || link.url}
      </a>}
      <div className="al-menu-anchor" ref={menuAnchor}>
        <button type="button" className="links-view__local-action" aria-label={`链接操作 ${link.title || link.url}`}
          aria-expanded={menu} aria-haspopup="menu" onClick={() => setMenu(!menu)}>
          <IconMore size={15} />
        </button>
        {menu && <LinkMenuPopup anchor={menuAnchor} onClose={() => setMenu(false)}>
            {isWeb && <button type="button" role="menuitem" onClick={() => {
              setMenu(false);
              setEditing(true);
            }}><IconPencil size={15} />编辑链接</button>}
            {isLocal && <button type="button" role="menuitem" onClick={() => void run(() => open('reveal'))}>
              <IconFolder size={15} />在文件夹中显示
            </button>}
            <button type="button" role="menuitem" onClick={() => void run(() => navigator.clipboard.writeText(link.url))}>
              <IconCopy size={15} />复制链接
            </button>
            <button type="button" role="menuitem" onClick={() => void run(async () => {
              if (!window.confirm(`删除链接「${link.title ?? link.url}」？`)) return;
              const response = await window.todoList.link.remove(link.id);
              if (!response.ok) throw Error(response.message ?? '删除失败');
              await onChanged();
            })}><IconTrash size={15} />删除链接</button>
        </LinkMenuPopup>}
      </div>
    </div>
    {editing && <AddLinkDialog
      initialWebLink={{ url: link.url, title: link.title ?? '', description: link.description ?? '' }}
      onCancel={() => setEditing(false)}
      onSave={async ({ url, title, description }) => {
        const response = await window.todoList.link.update({ id: link.id, url, title, description });
        if (!response.ok) throw Error(response.message ?? '保存失败');
        await onChanged();
        setEditing(false);
      }}
    />}
  </li>
  );
};

/** 附件的展示名。磁盘路径是 `{ulid}-{原名}.{ext}` —— 去掉 ulid 前缀就是
 *  用户认识的那个文件名（和 InboxStore.read() 的还原规则一致）。
 *  附件没有 companion document 行了(schema v21)，展示名只能从这里推导。 */
function attachmentName(att: InboxAttachment): string {
  const raw = att.filePath.split(/[\\/]/).pop() ?? '附件';
  const dash = raw.indexOf('-');
  return (dash >= 0 ? raw.slice(dash + 1) : raw) || '附件';
}

/** 附件 section — 与 链接 一致：任务附件文件的扁平列表。
 *  数据来自 `inbox.*`（二进制存在 SQLite inbox_attachments 表）。附件不是
 *  文档，没有任务目录里的文件，所以它不参与「文档」工作区。 */
const AttachmentsView: React.FC<{ todoId: string }> = ({ todoId }) => {
  const { attachments, refresh } = useAttachments(todoId);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const pickFiles = useCallback(async (files: FileList | null): Promise<void> => {
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result as string);
        r.onerror = () => reject(r.error);
        r.readAsDataURL(file);
      });
      // attachBlob 一次就够了：它落盘 + 写 inbox_attachments 行，展示名从
      // 磁盘文件名推导(见 attachmentName)。以前还要补一条 document 行，
      // 那已经随 schema v21 一起没了。
      await window.todoList.inbox.attachBlob({
        todoId,
        dataUrl,
        filename: file.name,
        mime: file.type || 'application/octet-stream',
      });
    }
    await refresh();
  }, [todoId, refresh]);

  const [previewing, setPreviewing] = useState<InboxAttachment | null>(null);

  const removeAttachment = useCallback(async (att: InboxAttachment): Promise<void> => {
    const display = attachmentName(att);
    if (!window.confirm(`删除附件「${display}」？`)) return;
    await window.todoList.inbox.remove({ id: att.id });
    await refresh();
  }, [refresh]);

  // 附件名 inline 编辑：
  //   - 默认展示文件名（点击触发 openAttachment：图片预览 / 非图片下载）
  //   - 双击或点铅笔按钮 → 切到 input；Enter 提交，Esc 取消，失焦也提交
  //   - 提交走 inbox.rename —— main 端搬磁盘文件、更新 file_path，并扫
  //     同一 task 的所有 .md 替换 inline image alt。MarkdownEditor 那边靠
  //     'content' broadcast 自动重读。
  //   - 失败时回滚 input 文本并 toast。
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState('');
  const [renaming, setRenaming] = useState(false);

  const startEdit = useCallback((a: InboxAttachment): void => {
    setEditingId(a.id);
    setEditingDraft(attachmentName(a));
  }, []);

  const cancelEdit = useCallback((): void => {
    setEditingId(null);
    setEditingDraft('');
  }, []);

  const commitEdit = useCallback(async (a: InboxAttachment): Promise<void> => {
    const next = editingDraft.trim();
    if (!next || next === attachmentName(a)) {
      cancelEdit();
      return;
    }
    setRenaming(true);
    try {
      const res = await window.todoList.inbox.rename({ id: a.id, title: next });
      if (!res.ok) throw new Error(res.message ?? res.code ?? '改名失败');
      cancelEdit();
      // content 广播会触发 useAttachments 重读，但保险起见
      // 显式调一下 —— 这里写时序是 rename 已经成功，广播已经发出。
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      window.alert(`重命名失败：${msg}`);
    } finally {
      setRenaming(false);
    }
  }, [editingDraft, cancelEdit]);

  // 附件名/预览链接原先用 <a href="attachment://<id>">，点击会让整个
  // BrowserWindow 导航到该协议 URL——Chromium 以黑底渲染裸图片字节、且无
  // 返回按钮。这里拦截点击，图片走 in-app lightbox，非图片触发下载。
  const openAttachment = useCallback(async (att: InboxAttachment): Promise<void> => {
    if (att.mime.startsWith('image/')) {
      setPreviewing(att);
      return;
    }
    const res = await window.todoList.inbox.read({ id: att.id });
    if (res.ok) {
      const a = document.createElement('a');
      a.href = res.data.dataUrl;
      a.download = attachmentName(att);
      a.click();
    }
  }, []);

  return (
    <div className="attachments-view">
      <ul className="attachments-view__list">
        {!attachments.length && <li className="links-view__empty">暂无附件</li>}
        {attachments.map((a) => {
          const title = attachmentName(a);
          const isImage = a.mime.startsWith('image/');
          // title 属性挂详细数据：原始路径 + mime（hover 才展开，不挤占 UI）
          const detail = `${a.filePath}\n${a.mime}`;
          const label = isImage ? '预览' : '下载';
          const isEditing = editingId === a.id;
          return (
            <li key={a.id} className="attachments-view__item" title={detail}>
              <IconAttach size={14} />
              {isEditing ? (
                <input
                  className="attachments-view__name-input"
                  value={editingDraft}
                  autoFocus
                  disabled={renaming}
                  aria-label="重命名附件"
                  onChange={(e) => setEditingDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void commitEdit(a);
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      cancelEdit();
                    }
                  }}
                  onBlur={() => { void commitEdit(a); }}
                />
              ) : (
                <button
                  type="button"
                  className="attachments-view__name"
                  title={title}
                  onClick={() => { void openAttachment(a); }}
                  onDoubleClick={() => { startEdit(a); }}
                >
                  {title}
                </button>
              )}
              {!isEditing && (
                <button
                  type="button"
                  className="attachments-view__rename"
                  title="重命名附件"
                  aria-label="重命名附件"
                  onClick={() => { startEdit(a); }}
                >
                  <IconPencil size={12} />
                </button>
              )}
              <button
                type="button"
                className="attachments-view__open"
                title={label}
                aria-label={label}
                onClick={() => { void openAttachment(a); }}
              >
                {label}
              </button>
              <button
                type="button"
                className="attachments-view__remove"
                title="删除附件"
                aria-label="删除附件"
                disabled={isEditing}
                onClick={() => { void removeAttachment(a); }}
              >
                <IconTrash size={12} />
              </button>
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        className="attachments-view__add"
        title="添加附件"
        aria-label="添加附件"
        onClick={() => fileInputRef.current?.click()}
      >
        <IconPlus size={14} />
      </button>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => { void pickFiles(e.target.files); e.target.value = ''; }}
      />
      {previewing && (
        <ImageLightbox attachment={previewing} onClose={() => setPreviewing(null)} />
      )}
    </div>
  );
};

/** 图片附件的 in-app 预览：全屏遮罩 + 居中图片，点击/Esc 关闭。
 *  直接用 attachment://<id> 作为 <img src>（协议返回带 Content-Type 的字节，
 *  内联渲染没问题——只有 <a href> 导航整个窗口才会黑屏）。 */
const ImageLightbox: React.FC<{ attachment: InboxAttachment; onClose: () => void }> = ({ attachment, onClose }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    (
      <div
        className="image-lightbox"
        role="dialog"
        aria-modal="true"
        aria-label="图片预览"
        onClick={onClose}
      >
        <img
          className="image-lightbox__img"
          src={`attachment://${attachment.id}`}
          alt=""
          onClick={(e) => e.stopPropagation()}
        />
        <button
          type="button"
          className="image-lightbox__close"
          title="关闭（Esc）"
          aria-label="关闭"
          onClick={onClose}
        >
          ×
        </button>
      </div>
    ),
    document.body,
  );
};

/** 子任务的创建入口已迁移到任务列表行尾（hover 行尾 + 按钮 → 就地 input）。
 *  详情页不再单独展示子任务 section —— 列表树就是唯一的真实来源。 */

export const TodoEditorPane: React.FC<{
  todoId: string;
  /** 打开文档工作区全屏（隐藏任务列表，AI 面板保留） */
  onFullscreen?: () => void;
  /** 当前活动文档 tab id —— 上提到 App，避免 normal ↔ fullscreen 模式下
   *  DocumentsView 卸载/重挂载后丢失选中（不传则 DocumentsView 回退到自有状态） */
  selectedDocId?: string | null;
  onSelectDoc?: (tabId: string) => void;
}> = ({ todoId, onFullscreen, selectedDocId, onSelectDoc }) => {
  const { todo, loading, error, refresh } = useTodo(todoId);

  const [tagDraft, setTagDraft] = useState<string[]>([]);
  const [priority, setPriority] = useState<Priority>('low');
  const [dueAt, setDueAt] = useState<number | null>(null);
  const [status, setStatus] = useState<TodoStatus>('next');
  const activityRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!todo) return;
    setTagDraft(todo.tags ?? []);
    setPriority(todo.priority);
    setDueAt(todo.dueAt ?? null);
    setStatus(todo.status);
  }, [todo]);

  const commitMeta = async (
    patch: Parameters<typeof window.todoList.todo.update>[1],
  ): Promise<void> => {
    if (!todo) return;
    await window.todoList.todo.update(todo.id, patch);
  };

  // 今日 toggle —— 与列表端 TaskRow 的 onTogglePlan 完全同形：写入则给今天
  // 日期串（tz 稳定），移除则显式 null。useTodo 通过 app:data-changed 自动
  // 重新拉取本行，所以这里不需要手动 refresh；列表也会同步刷新。
  const todayKey = useMemo(() => todayDateKey(), []);
  const togglePlannedForToday = useCallback(async (): Promise<void> => {
    if (!todo) return;
    const next = todo.plannedFor === todayKey ? null : todayKey;
    await window.todoList.todo.update(todo.id, { plannedFor: next });
  }, [todo, todayKey]);

  // Push a task-level focus pointer. DocumentsView will push a more-specific
  // document/drawing focus as the user picks tabs; this broader pointer is
  // what the AI sees when the user is in the basic-info / links / activity
  // regions (no doc open yet) — giving the AI at minimum the task's id and
  // title so it can ground its answers.
  //
  // MUST be called unconditionally on every render (hooks rules). When the
  // task isn't loaded yet we pass null — main treats that as "nothing
  // focused" and the AI's app.currentContext tool returns null.
  useFocusSync(
    todo
      ? { kind: 'task', todoId: todo.id, taskTitle: todo.title }
      : null,
  );

  // Show the loading screen only when we don't yet have a todo for the
  // requested todoId. Refetches triggered by app:data-changed flip
  // `loading` back to true every time the AI or another surface mutates
  // the row — including our own progress.log. Unmounting here would
  // tear down ProgressInline and drop the pendingEntryId state we set
  // in the .then right after the progress IPC resolved, so the "add a
  // note" popover would open for a frame and then disappear (or never
  // appear at all if the refetch outruns the IPC). Keep the editor
  // mounted with the cached todo during a refetch — the new value lands
  // via setTodo() shortly after. The `todo.id !== todoId` check still
  // shows the spinner when the user picks a *different* task (cached
  // todo no longer matches the requested id).
  if (!todo || todo.id !== todoId) {
    if (error) return <div className="task-load-error" role="alert"><span>任务加载失败：{error}</span><button type="button" onClick={() => void refresh()}>重试</button></div>;
    if (!loading) return <div className="editor-pane__loading">任务不存在，或已被删除。</div>;
    return <div className="task-loading" role="status" aria-label="加载任务详情中"><span /><span /><span /></div>;
  }
  const isGroup = todo.kind === 'group';

  return (
    <div className="editor-pane editor-pane--sections">
      {error && <div className="task-load-error" role="alert"><span>刷新失败，已有内容已保留：{error}</span><button type="button" onClick={() => void refresh()}>重试</button></div>}
      {/* ===== 基本信息 (no heading — the title is the hero) ===== */}
      <section className="editor-pane__section editor-pane__section--basic">
        <div className="editor-pane__title-line">
          {isGroup ? (
            <span className="editor-pane__group-icon" role="img" aria-label="分组" title="分组">
              <IconFolder size={22} />
            </span>
          ) : <StatusSelect
            status={status}
            onChange={(v) => { setStatus(v); void commitMeta({ status: v }); }}
            variant="icon"
          />}
          {/* 今日 toggle —— 与列表端 TaskRow 的同款实心/空心圆点。
              复用 .task-row__plan-btn 样式保证两处视觉一致；
              aria-pressed 同时给屏幕阅读器和 is-active 高亮信号。
              归档任务不显示，与列表 archivedView 的隐藏条件对齐。 */}
          {!isGroup && !todo.archivedAt && (() => {
            const isPlanned = todo.plannedFor === todayKey;
            return (
              <button
                type="button"
                className={`task-row__action task-row__plan-btn${isPlanned ? ' is-active' : ''}`}
                aria-label={isPlanned ? '今天不做了' : '今天要做的'}
                title={isPlanned ? '今天不做了' : '今天要做的'}
                aria-pressed={isPlanned}
                onClick={() => { void togglePlannedForToday(); }}
              >
                <TodayGlyph planned={isPlanned} />
              </button>
            );
          })()}
          <InlineTitle
            value={todo.title}
            onCommit={(next) => { void commitMeta({ title: next }); }}
          />
          <span
            className="editor-pane__created"
            title={new Date(todo.createdAt).toLocaleString()}
          >
            创建于 {new Date(todo.createdAt).toLocaleDateString()}
          </span>
        </div>

        <div className="editor-pane__meta">
          {!isGroup && (
            <>
              <PriorityPicker
                value={priority}
                onChange={(p) => { setPriority(p); void commitMeta({ priority: p }); }}
              />
              <DatePicker
                value={dueAt}
                onChange={(d) => { setDueAt(d); void commitMeta({ dueAt: d }); }}
              />
            </>
          )}
          <TagInput
            value={tagDraft}
            onChange={(tags) => { setTagDraft(tags); void commitMeta({ tags }); }}
            taskContext={todo ? { title: todo.title } : null}
          />
        </div>

        {/* Progress gets its own row so the bar can span the full width and
            reads as a first-class status of the task, not a tucked-away chip. */}
        {!isGroup && <div className="editor-pane__progress-row">
          <ProgressInline todoId={todo.id} progress={todo.progress} />
        </div>}
      </section>

      {/* ===== 链接 / 文档 / 动态 — these scroll, the header above does not.
            Keeping the scroll root here (not on the whole pane) means the
            基本信息 popovers are never clipped by an overflow ancestor. ===== */}
      <div className="editor-pane__scroll">
        <section className="editor-pane__section editor-pane__section--resources">
          <h2 className="editor-pane__section-title">链接</h2>
          <LinksView todoId={todo.id} />
        </section>

        <section className="editor-pane__section editor-pane__section--resources">
          <h2 className="editor-pane__section-title">附件</h2>
          <AttachmentsView todoId={todo.id} />
        </section>

        <TaskMetadataEditor key={todo.id} todo={todo} />

        <section className="editor-pane__section editor-pane__section--docs">
          <div className="editor-pane__section-head">
            <h2 className="editor-pane__section-title">文档</h2>
            <button
              type="button"
              className="editor-pane__section-action"
              title="在文件管理器中显示此任务的 Markdown 文件"
              aria-label="在文件管理器中显示任务文件"
              onClick={() => {
                void window.todoList.app.openTaskDir(todo.id).then((res) => {
                  if (!res.ok) {
                    // eslint-disable-next-line no-alert
                    alert(`打开目录失败：${res.message ?? res.code ?? '未知错误'}`);
                  }
                });
              }}
            >
              <IconExternal size={14} />
            </button>
          </div>
          <DocumentsView
            todoId={todo.id}
            taskTitle={todo.title}
            isGroup={isGroup}
            onFullscreen={onFullscreen}
            selectedDocId={selectedDocId ?? todo.selectedDocTab ?? null}
            onSelectDoc={onSelectDoc ?? null}
          />
        </section>

        {!isGroup && <section className="editor-pane__section" ref={activityRef}>
          <h2 className="editor-pane__section-title">动态</h2>
          <ProgressTimeline todoId={todo.id} />
        </section>}
      </div>
    </div>
  );
};
