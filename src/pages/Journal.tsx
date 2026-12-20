import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Mic, Send, Sparkles, Volume2, VolumeX, Trash2, Moon, X } from 'lucide-react';
import type { BlockReason, ChatMessage, Insight, JournalEntry, Pattern, ReviewOpening, ReviewWrapUp } from '../lib/types';
import { useStore, api } from '../lib/api';
import { useSpeech, speak, speechSupported } from '../lib/speech';
import { addDays, label, weekday } from '../lib/date';
import type { Nav } from '../App';
import { TrendChart } from '../components/charts';
import { AsyncButton, Empty, MOOD_COLOR, MOOD_TEXT, Sheet, useToast } from '../components/ui';

export const REASON_TEXT: Record<BlockReason, string> = { no_time: '时间不够', too_hard: '太难', unwilling: '不想做', unexpected: '意外情况', other: '其他' };

/** 复盘：底部中间按钮进入。先和成长“对账”，聊完一次写回成长和记录 */
export function Review({ nav }: { nav: Nav }) {
  return (
    <main className="page">
      <h1 className="page-title">今日复盘</h1>
      <p className="page-sub">聊两分钟今天的事。我会帮你同步任务和习惯，并记下没做到的原因。</p>
      <Chat onSaved={() => nav.go('today')} />
    </main>
  );
}

type View = 'timeline' | 'trends';

/** 记录：放在“我的”里。时间线 + 生活因素和目标进展的规律 */
export default function Records({ nav }: { nav: Nav }) {
  const [view, setView] = useState<View>('timeline');
  const [goalId, setGoalId] = useState<string>('');
  const { state } = useStore();
  return (
    <main className="page">
      <button className="link row" style={{ gap: 4, textDecoration: 'none', color: 'var(--ink-2)', marginTop: 8 }} onClick={() => nav.go('profile')}><ArrowLeft size={16} />我的</button>
      <h1 className="page-title">记录</h1>
      <p className="page-sub">每次复盘都会留在这里。看看哪些生活因素在影响你的目标。</p>
      <div className="tabs" role="tablist">
        {(['timeline', 'trends'] as View[]).map((v) => (
          <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)}>
            {{ timeline: '时间线', trends: '规律' }[v]}
          </button>
        ))}
      </div>
      {view === 'timeline' && (
        <>
          {state!.goals.length > 0 && (
            <select className="input" style={{ marginBottom: 12 }} value={goalId} onChange={(e) => setGoalId(e.target.value)} aria-label="按目标筛选">
              <option value="">全部复盘</option>
              {state!.goals.map((g) => <option key={g.id} value={g.id}>只看和「{g.title}」有关的</option>)}
            </select>
          )}
          <Timeline goalId={goalId} onStart={() => nav.go('journal', { startChat: true })} />
        </>
      )}
      {view === 'trends' && <Trends nav={nav} />}
    </main>
  );
}

// ---------------- 陪伴式对话 ----------------

const FALLBACK_OPENING = '今天过得怎么样？可以随便说说，发生了什么、心情如何都行。';

function Chat({ onSaved }: { onSaved: () => void }) {
  const { today, state, act, refresh } = useStore();
  const existing = state!.journals.find((j) => j.date === today);
  const [opening, setOpening] = useState<ReviewOpening | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([{ role: 'assistant', content: FALLBACK_OPENING }]);
  const [wrapUp, setWrapUp] = useState<ReviewWrapUp | null>(null);

  // 成长 → 复盘：根据今天的任务、习惯和落后情况生成开场和今日清单
  const loadOpening = async () => {
    const o = await api<ReviewOpening>(`/review/opening?date=${today}`).catch(() => null);
    if (!o) return;
    setOpening(o);
    setMessages((m) => (m.length === 1 && m[0].role === 'assistant' ? [{ role: 'assistant', content: o.greeting }] : m));
  };
  useEffect(() => {
    loadOpening();
  }, [today, state?.habits, state?.goals]);
  const [input, setInput] = useState('');
  const [previewId, setPreviewId] = useState<string>();
  useEffect(() => setPreviewId(undefined), [today]);
  const decide = async (accept: boolean) => {
    if (!previewId || thinking) return;
    setThinking(true);
    setErr(null);
    try {
      const {reply} = await act<{reply:string}>('/plan/decision',{body:{previewId,accept}});
      setMessages(m=>[...m,{role:'assistant',content:reply}]);
      setPreviewId(undefined);
    } catch (e) {
      setErr((e as Error).message);
      setPreviewId(undefined);
    } finally { setThinking(false); }
  };
  const [progress,setProgress]=useState("");
  const [thinking, setThinking] = useState(false);
  const [voiceOut, setVoiceOut] = useState(false);
  const [draft, setDraft] = useState<Omit<JournalEntry, 'id'> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const userTurns = messages.filter((m) => m.role === 'user').length;

  const send = async (text: string) => {
    const content = text.trim();
    if (!content || thinking) return;
    const next: ChatMessage[] = [...messages, { role: 'user', content, at: new Date().toISOString() }];
    setMessages(next);
    setInput('');
    setThinking(true);
    setErr(null);
    try {
      setPreviewId(undefined);
      const { reply, created, error, previewId } = await api<{ previewId?: string; reply?: string; created?: string; error?: string }>('/journal/reply', { progress:setProgress, body: { messages: next, date: today } });
      setPreviewId(previewId);
      if (reply) setMessages([...next, { role: 'assistant', content: reply, at: new Date().toISOString() }]);
      if (error) setErr(error);
      if (created) {
        await refresh();
        await loadOpening();
      }
      if (voiceOut && reply) speak(reply);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setProgress('');
      setThinking(false);
    }
  };

  const speech = useSpeech(send);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, thinking, progress, speech.interim]);

  return (
    <>
      {opening && (opening.tasks.length > 0 || opening.habits.length > 0) && (
        <div className="card" style={{ padding: '4px 16px', marginBottom: 8 }}>
          <div className="faint" style={{ padding: '8px 0 2px' }}>今日清单 · 可以直接点，也可以在聊天里说</div>
          {opening.tasks.map((t) => (
            <div key={t.id} className={`task ${t.status === 'done' ? 'is-done' : ''}`} style={{ padding: '8px 0' }}>
              <button className={`check ${t.status}`} aria-label={t.status === 'done' ? '标记为未完成' : '标记为完成'} onClick={() => act(`/goals/${t.goalId}/tasks/${t.id}`, { method: 'PATCH', body: { status: t.status === 'done' ? 'todo' : 'done' } })}>
                {t.status === 'done' && <Check size={14} strokeWidth={3} />}
              </button>
              <div className="grow">
                <div className="t-title">{t.title}</div>
                <div className="t-meta"><span>{t.due < today ? '逾期' : '今天'}</span><span>{t.goalTitle}</span></div>
              </div>
            </div>
          ))}
          {opening.habits.map((h) => (
            <div key={h.id} className="task" style={{ padding: '8px 0' }}>
              <button
                className={`check ${h.done ? 'done' : h.done === false ? 'missed' : ''}`}
                aria-label={`${h.title}：${h.done === null ? '未记录' : h.done ? '做到了' : '没做到'}，点击切换`}
                onClick={() => act(`/habits/${h.id}/log`, { body: { date: today, done: h.done === null ? true : h.done ? false : null } })}
              >
                {h.done && <Check size={14} strokeWidth={3} />}
                {h.done === false && <X size={13} strokeWidth={3} />}
              </button>
              <div className="grow"><div className="t-title">{h.title}</div><div className="t-meta"><span>习惯</span></div></div>
            </div>
          ))}
        </div>
      )}
      {existing && userTurns === 0 && (
        <p className="faint" style={{ marginTop: 0 }}>今天已经复盘过一次，再整理会覆盖今天的记录。</p>
      )}
      {wrapUp && (
        <div className="insight" style={{ marginBottom: 8 }}>
          <div className="ai-tag"><Sparkles size={12} /> 今天的小结</div>
          <p style={{ color: 'var(--ink)' }}>{wrapUp.text}</p>
          {wrapUp.lighten && (
            <div className="row" style={{ marginTop: 10 }}>
              <AsyncButton className="btn small" onClick={async () => {
                const r = await act<{ moved: number }>('/review/lighten', { body: { taskIds: wrapUp.lighten!.moveTaskIds } });
                setWrapUp({ ...wrapUp, lighten: undefined, text: `${wrapUp.text.replace(/要不要.*$/, '')}已把其余 ${r.moved} 项挪到周末。` });
              }}>好，挪到周末</AsyncButton>
              <button className="btn small ghost" onClick={() => setWrapUp({ ...wrapUp, lighten: undefined })}>保持不变</button>
            </div>
          )}
        </div>
      )}
      <div className="chat" aria-live="polite">
        {messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>{m.content}</div>
        ))}
        {speech.interim && <div className="bubble user interim">{speech.interim}</div>}
        {thinking && <div className="bubble assistant interim">{progress || "…"}</div>}
        {previewId && <div className="row">
          <button className="btn small" disabled={thinking} onClick={()=>decide(true)}>确认调整</button>
          <button className="btn small ghost" disabled={thinking} onClick={()=>decide(false)}>取消</button>
        </div>}
        <div ref={endRef} />
      </div>

      {userTurns >= 1 && !previewId && !thinking && (
        <div className="row" style={{ justifyContent: 'center', margin: '4px 0 8px' }}>
          <AsyncButton
            className={userTurns >= 3 ? 'btn marker' : 'btn ghost small'}
            busyText="正在整理…"
            onClick={async () => setDraft(await api('/journal/extract', { body: { messages, date: today } }))}
          >
            <Sparkles size={15} />整理成日记
          </AsyncButton>
        </div>
      )}
      {(err || speech.error) && <p className="error">{err || speech.error}</p>}

      <div className="composer">
        <button
          className={`round mic ${speech.listening ? 'on' : ''}`}
          aria-label={speech.listening ? '结束说话' : '按下开始说话'}
          aria-pressed={speech.listening}
          disabled={!speechSupported}
          title={speechSupported ? '点击开始说话，再次点击结束' : '当前浏览器不支持语音识别，请用 Chrome 或直接打字'}
          onClick={() => (speech.listening ? speech.stop() : speech.start())}
        >
          <Mic size={20} />
        </button>
        <textarea
          className="textarea"
          rows={1}
          value={input}
          placeholder={speech.listening ? '正在听…' : '说说今天…'}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send(input);
            }
          }}
        />
        {input.trim() ? (
          <button className="round send" aria-label="发送" onClick={() => send(input)}>
            <Send size={18} />
          </button>
        ) : (
          <button className="round" style={{ background: 'var(--paper-2)' }} aria-label={voiceOut ? '关闭语音朗读' : '开启语音朗读'} aria-pressed={voiceOut} onClick={() => setVoiceOut(!voiceOut)}>
            {voiceOut ? <Volume2 size={18} /> : <VolumeX size={18} />}
          </button>
        )}
      </div>

      {draft && (
        <DraftSheet
          draft={draft}
          onClose={() => setDraft(null)}
          onSaved={(w) => {
            setDraft(null);
            setWrapUp(w);
            setMessages([{ role: 'assistant', content: FALLBACK_OPENING }]);
            loadOpening();
            if (!w) onSaved();
          }}
        />
      )}
    </>
  );
}

function DraftSheet({ draft, onClose, onSaved }: { draft: Omit<JournalEntry, 'id'>; onClose: () => void; onSaved: (w: ReviewWrapUp | null) => void }) {
  const { state, act } = useStore();
  const [d, setD] = useState(draft);
  const [keepUpdates, setKeepUpdates] = useState(() => new Set(draft.taskUpdates.map((u) => u.taskId)));
  const [keepHabits, setKeepHabits] = useState(() => new Set((draft.habitUpdates || []).map((u) => u.habitId)));
  const habitTitle = (id: string) => state!.habits.find((h) => h.id === id)?.title || '习惯';
  const done = d.taskUpdates.filter((u) => u.status === 'done');
  const skipped = d.taskUpdates.filter((u) => u.status !== 'done');
  const setReason = (taskId: string, reason: BlockReason) => setD({ ...d, taskUpdates: d.taskUpdates.map((u) => (u.taskId === taskId ? { ...u, reason } : u)) });
  const [keepMem, setKeepMem] = useState(() => new Set<string>());
  const toast = useToast();
  const taskTitle = (goalId: string, taskId: string) => state!.goals.find((g) => g.id === goalId)?.tasks.find((t) => t.id === taskId)?.title || '任务';
  const flip = <T,>(set: Set<T>, v: T) => {
    const n = new Set(set);
    n.has(v) ? n.delete(v) : n.add(v);
    return n;
  };

  return (
    <Sheet title="确认今天的复盘" onClose={onClose}>
      <p className="faint" style={{ marginTop: -8 }}>这些是我从对话里理解到的，按会写到哪里分了组。可以修改，只有你确认后才会保存。</p>

      {done.length > 0 && (
        <>
          <h2 className="section" style={{ marginTop: 8 }}>目标进展<small>写到“成长”</small></h2>
          <div className="card" style={{ marginBottom: 4 }}>
            {done.map((u) => (
              <label key={u.taskId} className="row" style={{ alignItems: 'flex-start', padding: '6px 0' }}>
                <input type="checkbox" checked={keepUpdates.has(u.taskId)} onChange={() => setKeepUpdates(flip(keepUpdates, u.taskId))} style={{ marginTop: 5 }} />
                <span className="grow">
                  完成了「{taskTitle(u.goalId, u.taskId)}」
                  {u.note && <span className="faint" style={{ display: 'block' }}>“{u.note}”</span>}
                </span>
              </label>
            ))}
          </div>
        </>
      )}

      {(d.habitUpdates || []).length > 0 && (
        <>
          <h2 className="section">习惯<small>写到“成长”</small></h2>
          <div className="card" style={{ marginBottom: 4 }}>
            {(d.habitUpdates || []).map((u) => (
              <label key={u.habitId} className="row" style={{ alignItems: 'flex-start', padding: '6px 0' }}>
                <input type="checkbox" checked={keepHabits.has(u.habitId)} onChange={() => setKeepHabits(flip(keepHabits, u.habitId))} style={{ marginTop: 5 }} />
                <span className="grow">
                  「{habitTitle(u.habitId)}」{u.done ? '做到了' : '没做到'}{u.value ? `（${u.value}）` : ''}
                  {u.note && <span className="faint" style={{ display: 'block' }}>“{u.note}”</span>}
                </span>
              </label>
            ))}
          </div>
        </>
      )}

      {skipped.length > 0 && (
        <>
          <h2 className="section">没做的和原因<small>原因由 AI 判断，可以改</small></h2>
          <div className="card" style={{ marginBottom: 4 }}>
            {skipped.map((u) => (
              <div key={u.taskId} style={{ padding: '6px 0' }}>
                <label className="row" style={{ alignItems: 'flex-start' }}>
                  <input type="checkbox" checked={keepUpdates.has(u.taskId)} onChange={() => setKeepUpdates(flip(keepUpdates, u.taskId))} style={{ marginTop: 5 }} />
                  <span className="grow">
                    没做「{taskTitle(u.goalId, u.taskId)}」
                    {u.note && <span className="faint" style={{ display: 'block' }}>“{u.note}”</span>}
                  </span>
                </label>
                <div className="row wrap" style={{ gap: 4, marginTop: 6, paddingLeft: 28 }}>
                  {(Object.keys(REASON_TEXT) as BlockReason[]).map((r) => (
                    <button key={r} className={`chip ${u.reason === r ? 'marker' : ''}`} style={{ border: 0 }} aria-pressed={u.reason === r} onClick={() => setReason(u.taskId, r)}>{REASON_TEXT[r]}</button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <h2 className="section">今天的我<small>写到“记录”</small></h2>
      <label className="field">
        <span>概况</span>
        <textarea className="textarea" value={d.summary} onChange={(e) => setD({ ...d, summary: e.target.value })} />
      </label>

      <div className="grid2">
        <div className="field">
          <span>心情</span>
          <div className="row" style={{ gap: 4 }}>
            {[1, 2, 3, 4, 5].map((v) => (
              <button
                key={v}
                className="chip"
                aria-pressed={d.mood === v}
                aria-label={MOOD_TEXT[v]}
                title={MOOD_TEXT[v]}
                style={{ border: 0, width: 30, height: 30, padding: 0, justifyContent: 'center', background: d.mood === v ? MOOD_COLOR[v] : 'var(--paper-2)', color: d.mood === v ? '#fff' : 'var(--ink-2)' }}
                onClick={() => setD({ ...d, mood: v, moodLabel: MOOD_TEXT[v] })}
              >
                {v}
              </button>
            ))}
          </div>
          <span className="faint">{MOOD_TEXT[d.mood]}</span>
        </div>
        <label className="field">
          <span>压力：<b className="num">{d.stress}</b>/5</span>
          <input type="range" min={1} max={5} value={d.stress} onChange={(e) => setD({ ...d, stress: Number(e.target.value) })} />
          <span className="faint">{d.stressSources.length ? `来源：${d.stressSources.join('、')}` : '没有明显压力来源'}</span>
        </label>
      </div>

      {d.sleep && (
        <p className="row" style={{ gap: 6, margin: '0 0 12px' }}>
          <Moon size={15} color="var(--sky)" />
          {d.sleep.bedtime ? `${d.sleep.bedtime} 入睡` : ''}
          {d.sleep.wake ? ` · ${d.sleep.wake} 起床` : ''}
          {d.sleep.late && <span className="chip crimson">晚睡</span>}
        </p>
      )}

      {d.events.length > 0 && (
        <>
          <div className="faint">今天的事件</div>
          <ul className="dots" style={{ marginBottom: 12 }}>{d.events.map((e, i) => <li key={i}>{e}</li>)}</ul>
        </>
      )}

      {d.memoryCandidates.length > 0 && (
        <>
        <h2 className="section">要记住的事<small>写到“我的”</small></h2>
        <div className="card" style={{ marginBottom: 12 }}>
          {d.memoryCandidates.map((m) => (
            <label key={m} className="row" style={{ alignItems: 'flex-start', padding: '6px 0' }}>
              <input type="checkbox" checked={keepMem.has(m)} onChange={() => setKeepMem(flip(keepMem, m))} style={{ marginTop: 5 }} />
              <span className="grow">{m}</span>
            </label>
          ))}
          <p className="faint" style={{ margin: '4px 0 0' }}>记住的内容可以随时在“我的”里查看、关闭或删除。</p>
        </div>
        </>
      )}

      <AsyncButton
        className="btn block"
        busyText="保存中…"
        onClick={async () => {
          const r = await act<{ entry: JournalEntry; insights: Insight[]; wrapUp: ReviewWrapUp }>('/journal', {
            body: { ...d, taskUpdates: d.taskUpdates.filter((u) => keepUpdates.has(u.taskId)), habitUpdates: (d.habitUpdates || []).filter((u) => keepHabits.has(u.habitId)), keepMemories: [...keepMem] },
          });
          toast.show(r.insights.length ? `已保存，路书有 ${r.insights.length} 条新发现` : '已保存');
          setTimeout(() => onSaved(r.wrapUp || null), 700);
        }}
      >
        确认并保存
      </AsyncButton>
      {toast.node}
    </Sheet>
  );
}

// ---------------- 时间线 ----------------

function Timeline({ onStart, goalId }: { onStart: () => void; goalId?: string }) {
  const { state } = useStore();
  const [open, setOpen] = useState<JournalEntry | null>(null);
  const s = state!;
  // 每天的目标进展：当天到期的任务完成情况、当天的习惯打卡
  const dayProgress = (date: string) => {
    const ts = s.goals.filter((g) => !goalId || g.id === goalId).flatMap((g) => g.tasks.filter((t) => !t.rescheduled && t.due === date));
    const hs = s.habits.map((h) => h.logs.find((l) => l.date === date)).filter(Boolean);
    return { due: ts.length, done: ts.filter((t) => t.status === 'done').length, habits: hs.length, habitsDone: hs.filter((l) => l!.done).length };
  };
  const goal = goalId ? s.goals.find((g) => g.id === goalId) : undefined;
  const js = goal
    ? s.journals.filter((j) => j.taskUpdates.some((u) => u.goalId === goal.id) || goal.tasks.some((t) => t.evidence === j.id) || (goal.keywords || []).some((k) => j.messages.some((m) => m.role === 'user' && m.content.includes(k))))
    : s.journals;
  if (!js.length) {
    return (
      <Empty title={goal ? '还没有和这个目标有关的复盘' : '还没有记录'}>
        <p>从今天开始，花几分钟说说今天发生了什么。</p>
        <button className="btn small" onClick={onStart}><Mic size={15} />开始今日复盘</button>
      </Empty>
    );
  }
  return (
    <div className="timeline">
      {js.map((j) => {
        const [, m, d] = j.date.split('-');
        return (
          <div key={j.id} className="entry" role="button" tabIndex={0} onClick={() => setOpen(j)} onKeyDown={(e) => e.key === 'Enter' && setOpen(j)}>
            <div className="date">
              <b>{Number(d)}</b>
              {Number(m)}月 · {weekday(j.date)}
            </div>
            <div>
              <div className="row" style={{ gap: 6, marginBottom: 2 }}>
                <span className="mood-dot" style={{ background: MOOD_COLOR[j.mood] }} />
                <span className="faint">{MOOD_TEXT[j.mood]} · 压力 {j.stress}/5{j.sleep?.bedtime ? ` · ${j.sleep.bedtime} 入睡` : ''}</span>
              </div>
              <div>{j.summary}</div>
              {(() => {
                const p = dayProgress(j.date);
                return p.due || p.habits ? (
                  <div className="faint" style={{ marginTop: 4 }}>
                    {p.due ? `任务 ${p.done}/${p.due}` : ''}{p.due && p.habits ? ' · ' : ''}{p.habits ? `习惯 ${p.habitsDone}/${p.habits}` : ''}
                  </div>
                ) : null;
              })()}
              {j.tags.length > 0 && (
                <div className="row wrap" style={{ gap: 4, marginTop: 6 }}>
                  {j.tags.map((t) => <span key={t} className={`chip ${t === '晚睡' ? 'crimson' : t === '目标进展' ? 'moss' : ''}`}>{t}</span>)}
                </div>
              )}
            </div>
          </div>
        );
      })}
      {open && <EntrySheet entry={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function EntrySheet({ entry: j, onClose }: { entry: JournalEntry; onClose: () => void }) {
  const { state, act } = useStore();
  const taskTitle = (goalId: string, taskId: string) => state!.goals.find((g) => g.id === goalId)?.tasks.find((t) => t.id === taskId)?.title;
  return (
    <Sheet title={`${label(j.date)} ${weekday(j.date)}`} onClose={onClose}>
      <p style={{ marginTop: -6 }}>{j.summary}</p>
      <div className="metric-grid" style={{ marginBottom: 12 }}>
        <div className="metric"><span>心情</span><b>{MOOD_TEXT[j.mood]}</b></div>
        <div className="metric"><span>压力</span><b className="num">{j.stress}/5</b>{j.stressSources.length > 0 && <span>{j.stressSources.join('、')}</span>}</div>
      </div>
      {j.events.length > 0 && (<><div className="faint">事件</div><ul className="dots">{j.events.map((e, i) => <li key={i}>{e}</li>)}</ul></>)}
      {j.taskUpdates.length > 0 && (
        <>
          <div className="faint" style={{ marginTop: 12 }}>同步的目标进展</div>
          <ul className="dots">{j.taskUpdates.map((u) => <li key={u.taskId}>{u.status === 'done' ? '完成' : `没做（${REASON_TEXT[u.reason || 'other']}）`}：{taskTitle(u.goalId, u.taskId) || '（任务已调整）'}</li>)}</ul>
        </>
      )}
      {(j.habitUpdates || []).length > 0 && (
        <>
          <div className="faint" style={{ marginTop: 12 }}>同步的习惯打卡</div>
          <ul className="dots">{(j.habitUpdates || []).map((u) => <li key={u.habitId}>{state!.habits.find((h) => h.id === u.habitId)?.title || '习惯'}：{u.done ? '做到了' : '没做到'}{u.value ? `（${u.value}）` : ''}</li>)}</ul>
        </>
      )}
      <details style={{ marginTop: 14 }}>
        <summary className="faint" style={{ cursor: 'pointer' }}>原始对话（{j.messages.length} 条）</summary>
        <div className="chat" style={{ marginTop: 8 }}>
          {j.messages.map((m, i) => <div key={i} className={`bubble ${m.role}`}>{m.content}</div>)}
        </div>
      </details>
      <div style={{ marginTop: 18 }}>
        <AsyncButton
          className="btn small danger"
          onClick={async () => {
            if (!confirm('删除这条复盘？它同步的习惯打卡也会撤回，AI 将不再使用其中的内容。')) return;
            await act(`/journal/${j.id}`, { method: 'DELETE' });
            onClose();
          }}
        >
          <Trash2 size={14} />删除这条记录
        </AsyncButton>
      </div>
    </Sheet>
  );
}

// ---------------- 规律 ----------------

function Patterns({ nav }: { nav: Nav }) {
  const { state, act } = useStore();
  const [items, setItems] = useState<Pattern[] | null>(null);
  const [done, setDone] = useState<Record<string, string>>({});
  useEffect(() => {
    api<Pattern[]>('/patterns').then(setItems).catch(() => setItems([]));
  }, [state?.journals.length]);
  if (!items?.length) return null;
  return (
    <>
      <h2 className="section" style={{ marginTop: 4 }}>生活因素 × 目标进展<small>基于近四周记录</small></h2>
      <div className="stack">
        {items.map((p) => (
          <article key={p.id} className="insight warn">
            <div className="ai-tag"><Sparkles size={12} /> 从记录中发现</div>
            <h4>{p.title}</h4>
            <p>{p.body}</p>
            {p.evidence.length > 0 && (
              <details>
                <summary>依据（{p.evidence.length} 条）</summary>
                <ul className="dots">{p.evidence.map((e, i) => <li key={i}>{e}</li>)}</ul>
              </details>
            )}
            {p.suggestion && (
              <div className="card" style={{ marginTop: 10, background: 'var(--paper)' }}>
                <b>{p.suggestion.label}</b>
                <div className="faint" style={{ marginTop: 2 }}>{p.suggestion.detail}</div>
                <div className="row" style={{ marginTop: 10 }}>
                  {done[p.id] ? (
                    <>
                      <span className="chip moss">{done[p.id]}</span>
                      {p.suggestion.goalId && <button className="link" onClick={() => nav.go('goals', { goalId: p.suggestion!.goalId })}>去目标里看看</button>}
                      {p.suggestion.habitId && <button className="link" onClick={() => nav.go('goals', { habitId: p.suggestion!.habitId })}>去习惯里看看</button>}
                    </>
                  ) : (
                    <AsyncButton className="btn small" onClick={async () => {
                      const r = await act<{ message: string }>(`/patterns/${p.id}/apply`, { method: 'POST' });
                      setDone({ ...done, [p.id]: r.message });
                    }}>去处理：应用这个调整</AsyncButton>
                  )}
                </div>
              </div>
            )}
          </article>
        ))}
      </div>
    </>
  );
}

function Trends({ nav }: { nav: Nav }) {
  const { state, today } = useStore();
  const js = state!.journals;
  const days = Array.from({ length: 28 }, (_, i) => addDays(today, i - 27));
  const byDate = new Map(js.map((j) => [j.date, j]));
  const recent = js.filter((j) => j.date >= days[0]);
  if (recent.length < 3) return <Empty title="记录再多几天"><p>至少需要几天的记录，我才能看出你的规律。</p></Empty>;

  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const late = recent.filter((j) => j.sleep?.late).length;
  const sources = new Map<string, number>();
  for (const j of recent) for (const s of j.stressSources) sources.set(s, (sources.get(s) || 0) + 1);
  const topSources = [...sources.entries()].sort((a, b) => b[1] - a[1]);
  const highStress = recent.filter((j) => j.stress >= 4);

  return (
    <>
      <Patterns nav={nav} />
      <h2 className="section">近四周概况</h2>
      <div className="metric-grid">
        <div className="metric"><span>近 4 周记录</span><b className="num">{recent.length} 天</b></div>
        <div className="metric"><span>平均心情</span><b className="num">{avg(recent.map((j) => j.mood)).toFixed(1)}</b><span>满分 5</span></div>
        <div className="metric"><span>高压日</span><b className="num">{highStress.length} 天</b><span>压力 ≥ 4</span></div>
        <div className="metric"><span>晚睡</span><b className="num">{late} 天</b><span>晚于 23:30</span></div>
      </div>

      <h2 className="section">心情与压力<small>近 28 天</small></h2>
      <div className="card">
        <TrendChart
          labels={days.map(label)}
          min={1}
          max={5}
          series={[
            { name: '心情', values: days.map((d) => byDate.get(d)?.mood ?? null) },
            { name: '压力', values: days.map((d) => byDate.get(d)?.stress ?? null) },
          ]}
        />
      </div>

      {topSources.length > 0 && (
        <>
          <h2 className="section">压力来源</h2>
          <div className="card">
            {topSources.map(([k, n]) => (
              <div key={k} className="row" style={{ padding: '4px 0' }}>
                <span style={{ width: 40 }}>{k}</span>
                <div className="bar grow"><i style={{ width: `${(n / recent.length) * 100}%`, background: 'var(--ink-2)' }} /></div>
                <span className="faint num" style={{ width: 40, textAlign: 'right' }}>{n} 天</span>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}
