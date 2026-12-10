import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
  type JSX,
} from 'react';
import type { RendererTodoListApi } from '@ai-todo/app-ui';
import type {
  PetConfigureInput,
  PetSnapshot,
  RendererIpcResult,
  UserApprovalRequest,
  UserQuestionRequest,
} from '@ai-todo/contracts';
import type { GraphCompanion } from './GraphCompanion.js';
import { Approval, Questions } from './Interactions.js';

const labels: Record<string, string> = { queued: '排队中', working: '正在处理', waiting: '等待后续', attention: '需要回答', ready: '已交付', failed: '执行失败', blocked: '遇到阻碍', cancelled: '已停止' };
function unwrap<T>(result: RendererIpcResult<T>): T { if (!result.ok) throw new Error(result.message); return result.data; }
export type PetCompanionProps = Omit<ComponentProps<typeof GraphCompanion>, 'graph' | 'media'>;
export function PetApp({ Companion }: { Companion: ComponentType<PetCompanionProps> }): JSX.Element {
  const api: RendererTodoListApi = window.todoList;
  const [snapshot, setSnapshot] = useState<PetSnapshot>();
  const [error, setError] = useState(''), [text, setText] = useState(''), [target, setTarget] = useState('');
  const [sending, setSending] = useState(false), [tab, setTab] = useState<'chat' | 'work'>('chat');
  const [greeting, setGreeting] = useState(0), [quiet, setQuiet] = useState(0);
  const [approvals, setApprovals] = useState<UserApprovalRequest[]>([]), [questions, setQuestions] = useState<UserQuestionRequest[]>([]);
  const current = useRef(snapshot); current.current = snapshot;
  const composer = useRef<HTMLTextAreaElement>(null), messages = useRef<HTMLDivElement>(null);
  const hit = useRef<boolean | undefined>(undefined);
  const refresh = useCallback(async () => {
    try {
      const value = unwrap(await api.pet.snapshot());
      const url = new URL(location.href); url.searchParams.set('character', value.character); history.replaceState(null, '', url);
      setSnapshot(value);
    } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => {
    void refresh(); const off = api.on('pet:changed', () => void refresh());
    const expiry = setInterval(() => { const now = Date.now(); setApprovals(list => list.filter(q => q.expiresAtMs > now)); setQuestions(list => list.filter(q => !q.expiresAtMs || q.expiresAtMs > now)); setQuiet(v => v + 1); }, 1000);
    const belongs = (id?: string) => !!id && current.current?.sessionIds.includes(id);
    const a = api.on('ai:user-approval-request', request => { if (belongs(request.conversationId)) { setApprovals(prev => [...prev.filter(q => q.reqId !== request.reqId), request]); void api.pet.configure({ panelOpen: true }); } });
    const q = api.on('ai:user-question-request', request => { if (belongs(request.conversationId)) { setQuestions(prev => [...prev.filter(q => q.reqId !== request.reqId), request]); void api.pet.configure({ panelOpen: true }); } });
    const remove = ({ reqId }: { reqId: string }) => { setApprovals(list => list.filter(q => q.reqId !== reqId)); setQuestions(list => list.filter(q => q.reqId !== reqId)); };
    const cancelled = [api.on('ai:user-approval-cancelled', remove), api.on('ai:user-question-cancelled', remove), api.on('ai:user-approval-timeout', remove), api.on('ai:user-question-timeout', remove)];
    return () => { off(); a(); q(); cancelled.forEach(f => f()); clearInterval(expiry); };
  }, [refresh]);
  useEffect(() => { if (snapshot?.panelOpen) composer.current?.focus(); }, [snapshot?.panelOpen]);
  useEffect(() => { if (messages.current) messages.current.scrollTop = messages.current.scrollHeight; }, [snapshot?.messages.at(-1)?.text, tab]);
  const configure = async (patch: PetConfigureInput) => {
    try { unwrap(await api.pet.configure(patch)); setQuiet(0); await refresh(); } catch (e) { setError((e as Error).message); }
  };
  const send = async () => {
    if (!text.trim() || sending) return;
    setSending(true); setError('');
    try { unwrap(await api.pet.send({ id: crypto.randomUUID(), text, ...(target ? { workId: target } : {}) })); setText(''); setTarget(''); setQuiet(0); await refresh(); }
    catch (e) { setError((e as Error).message); } finally { setSending(false); }
  };
  const onHit = useCallback((value: boolean) => { if (hit.current !== value) { hit.current = value; void api.pet.hit(value); } }, []);
  if (!snapshot) return <div className="pet-loading" role="status">{error || '正在唤醒桌宠…'}<button onClick={() => void refresh()}>重新连接</button></div>;
  const name = snapshot.character === 'cat' ? '小猫' : '小狗';
  const active = snapshot.works.filter(w => ['queued','working'].includes(w.status)).length;
  const selected = snapshot.works.find(w => w.id === target);
  const recent = snapshot.messages.filter(m => m.role !== 'user' && !m.pending).at(-1);
  return <main className={`pet-root ${snapshot.panelOpen ? 'is-open' : ''}`}
    onPointerLeave={() => { if (!snapshot.panelOpen) onHit(false); }}
    onPointerMove={e => { if (!snapshot.panelOpen && e.target === e.currentTarget) onHit(false); }}
    onKeyDown={e => { if (e.key === 'Escape') void configure({ panelOpen: false }); }}>
    <span className="sr-only" role="status" aria-live="polite">{recent?.text.slice(0, 200)}</span>
    {snapshot.panelOpen && <section className="pet-panel" aria-label="桌宠对话" onPointerEnter={() => onHit(true)}>
      <header className="pet-header">
        <div className="pet-identity"><span className="pet-avatar">{snapshot.character === 'cat' ? '🐱' : '🐶'}</span><div><strong>和{name}聊聊</strong><small>{active ? `${active} 项工作正在进行，你可以继续聊天` : '我在这里，陪你把事情做好'}</small></div></div>
        <button aria-label="收起对话" title="收起对话（Esc）" onClick={() => void configure({ panelOpen: false })}>−</button>
      </header>
      <div className="pet-toolbar">
        <div className="pet-tabs" role="tablist" aria-label="对话与工作"><button role="tab" aria-selected={tab === 'chat'} onClick={() => setTab('chat')}>对话</button><button role="tab" aria-selected={tab === 'work'} onClick={() => setTab('work')}>工作 {snapshot.works.length || ''}</button></div>
        <select aria-label="选择桌宠" value={snapshot.character} onChange={e => void configure({ character: e.target.value as 'cat' | 'dog' })}><option value="cat">小猫</option><option value="dog">小狗</option></select>
      </div>
      <div className="pet-content" ref={messages} role="log" aria-label={tab === 'chat' ? '对话记录' : '执行工作'} aria-live="polite" aria-relevant="additions">
        {tab === 'chat' ? <>
          {!snapshot.messages.length && <div className="pet-welcome"><span>有事，慢慢说。</span><p>聊聊想法，或交给我一件需要花时间的事。后台工作时，我们也能继续说话。</p><button onClick={() => { setText('帮我整理一份本周工作复盘提纲'); composer.current?.focus(); }}>一起整理工作思路</button></div>}
          {snapshot.messages.map(m => <article key={m.id} className={`pet-message ${m.role}`}><small>{m.role === 'user' ? '你' : m.role === 'error' ? '需要处理' : name}{m.pending ? ' · 正在回复' : ''}</small><div>{m.text || '正在思考…'}</div>{!m.pending && m.tokensIn !== undefined && <small className="pet-usage">输入 {m.tokensIn.toLocaleString()} / 输出 {m.tokensOut?.toLocaleString()} tokens</small>}{m.workId && <button onClick={() => { setTarget(m.workId!); composer.current?.focus(); }}>继续这项工作</button>}</article>)}
        </> : <>
          {!snapshot.works.length && <div className="pet-welcome"><span>一起完成第一件事</span><p>在对话中明确交办长任务，我会在这里记录进展和结果。</p><button onClick={() => { setTab('chat'); composer.current?.focus(); }}>回到对话</button></div>}
          {[...snapshot.works].reverse().map(w => <article className="pet-work" key={w.id}><div><strong>{w.title}</strong><span className={`pet-status ${w.status}`}>{labels[w.status] ?? w.status}</span></div><p>{w.question ?? w.summary ?? '已承接，正在准备执行。'}</p><small>执行 {w.attempts} 次</small><div className="pet-row">
            {w.status !== 'cancelled' && <button onClick={() => { setTarget(w.id); setTab('chat'); composer.current?.focus(); }}>追加要求</button>}
            {['blocked','failed'].includes(w.status) && <button onClick={() => void api.pet.work({ id: w.id, action: 'retry' }).then(r => { unwrap(r); void refresh(); }).catch(e => setError(e.message))}>重试</button>}
            {!['ready','cancelled'].includes(w.status) && <button onClick={() => void api.pet.work({ id: w.id, action: 'cancel' }).then(r => { unwrap(r); void refresh(); }).catch(e => setError(e.message))}>停止工作</button>}
          </div></article>)}
        </>}
        {approvals.map(request => <Approval key={request.reqId} request={request} onDone={() => setApprovals(list => list.filter(q => q.reqId !== request.reqId))} />)}
        {questions.map(request => <Questions key={request.reqId} request={request} onDone={() => setQuestions(list => list.filter(q => q.reqId !== request.reqId))} />)}
      </div>
      {error && <div className="pet-error" role="alert">{error}<button onClick={() => { setError(''); void refresh(); }}>重新连接</button></div>}
      {!snapshot.configured && <div className="pet-error">请先在 AI待办的设置中配置模型，再回来和我聊天。</div>}
      <form className="pet-composer" onSubmit={e => { e.preventDefault(); void send(); }}>
        {selected && <div className="pet-target">继续：{selected.title}<button type="button" aria-label="改为普通对话" onClick={() => setTarget('')}>×</button></div>}
        <textarea ref={composer} aria-label="发送给桌宠的消息" placeholder={selected ? '补充要求或回答问题…' : '说说你想做什么…'} rows={2} value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
        <div className="pet-compose-footer"><small>Enter 发送 · Shift+Enter 换行</small>{snapshot.busy && <button type="button" onClick={() => void api.pet.stop().then(r => { unwrap(r); }).catch(e => setError(e.message))}>停止回复</button>}<button className="primary" disabled={!text.trim() || sending || !snapshot.configured}>{sending ? '发送中' : '发送'}</button></div>
      </form>
    </section>}
    {!snapshot.panelOpen && <button className="pet-bubble" onPointerEnter={() => onHit(true)} onClick={() => void configure({ panelOpen: true })}>{active ? `我在处理 ${active} 项工作，随时找我聊聊` : recent?.text.slice(0, 44) || '今天想一起做点什么？'}</button>}
    <div className="pet-body" onPointerMove={e => { if (!snapshot.panelOpen && e.target === e.currentTarget) onHit(false); }} onContextMenu={e => { e.preventDefault(); void configure({ panelOpen: true }); }}>
      <Companion key={snapshot.character} motion={snapshot.motion && !matchMedia('(prefers-reduced-motion: reduce)').matches}
        desktop={{ panelOpen: snapshot.panelOpen, wandering: false, action: snapshot.panelOpen ? 'idle' : quiet > 90 ? 'sleep' : quiet > 25 ? 'sit' : 'idle', direction: 1 }}
        thinking={snapshot.busy || active > 0} greeting={greeting} onHit={onHit} onActivate={() => { setGreeting(v => v + 1); void configure({ panelOpen: !snapshot.panelOpen }); }} />
      {snapshot.panelOpen && <div className="pet-controls" onPointerEnter={() => onHit(true)}><button onClick={() => void configure({ motion: !snapshot.motion })}>{snapshot.motion ? '暂停动画' : '开启动画'}</button><button onClick={() => void configure({ enabled: false })}>隐藏桌宠</button></div>}
    </div>
  </main>;
}
