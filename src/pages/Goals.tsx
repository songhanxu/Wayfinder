import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, Plus, Sparkles, Wand2, FileText, Pause, Play, Trash2 } from 'lucide-react';
import type { Adjustment, BlockReason, Goal, GoalSuggestion, Habit, JournalEntry, Report, Task } from '../lib/types';
import { api, useStore } from '../lib/api';
import { REASON_TEXT } from './Journal';
import { addDays, addMonths, label, relative } from '../lib/date';
import type { Nav } from '../App';
import { Ring, RouteChart } from '../components/charts';
import { AsyncButton, Bar, CAUSE_TEXT, Empty, MOOD_TEXT, Sheet, progressOf } from '../components/ui';

type View = 'goals' | 'habits' | 'reports';

export default function Goals({ nav }: { nav: Nav }) {
  const { state } = useStore();
  const [view, setView] = useState<View>(nav.focus.habitId ? 'habits' : 'goals');
  const [goalId, setGoalId] = useState<string | undefined>(nav.focus.goalId);
  const [creating, setCreating] = useState(!!nav.focus.createGoal);

  useEffect(() => {
    if (nav.focus.goalId) setGoalId(nav.focus.goalId);
    if (nav.focus.habitId) setView('habits');
  }, [nav.focus]);

  const goal = state!.goals.find((g) => g.id === goalId);
  if (goal) return <GoalDetail goal={goal} onBack={() => setGoalId(undefined)} />;

  return (
    <main className="page">
      <h1 className="page-title">计划</h1>
      <p className="page-sub">目标、习惯和阶段总结都在这里。每天的复盘会自动更新它们。</p>
      <div className="tabs" role="tablist">
        {(['goals', 'habits', 'reports'] as View[]).map((v) => (
          <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)}>
            {{ goals: '目标', habits: '习惯', reports: '阶段总结' }[v]}
          </button>
        ))}
      </div>
      {view === 'goals' && <GoalList onOpen={setGoalId} onCreate={() => setCreating(true)} />}
      {view === 'habits' && <Habits focusId={nav.focus.habitId} />}
      {view === 'reports' && <Reports />}
      {creating && <NewGoal onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setGoalId(id); }} />}
    </main>
  );
}

const HORIZON = { short: '短期', mid: '中期', long: '长期' };

/** 最近一次和这个目标有关的复盘：识别出它的任务，或提到它的关键词 */
function lastMention(g: Goal, journals: JournalEntry[]) {
  return journals.find((j) => j.taskUpdates.some((u) => u.goalId === g.id) || g.tasks.some((t) => t.evidence === j.id) || (g.keywords || []).some((k) => j.messages.some((m) => m.role === 'user' && m.content.includes(k))));
}

function GoalList({ onOpen, onCreate }: { onOpen: (id: string) => void; onCreate: () => void }) {
  const { state, today } = useStore();
  const goals = state!.goals;
  return (
    <>
      {goals.length === 0 ? (
        <Empty title="还没有目标">
          <p>告诉我你想达成什么，我会先分析可行性，再拆成每周可以执行的任务。</p>
          <button className="btn small" onClick={onCreate}><Plus size={15} />设定目标</button>
        </Empty>
      ) : (
        <div className="stack">
          {goals.map((g) => {
            const p = progressOf(g, today);
            const pending = g.adjustments.some((a) => a.status === 'pending');
            return (
              <button key={g.id} className="card goal-card" onClick={() => onOpen(g.id)}>
                <div className="row" style={{ gap: 6, marginBottom: 6 }}>
                  <span className="chip moss">{HORIZON[g.horizon]}</span>
                  {g.status !== 'active' && <span className="chip">{g.status === 'paused' ? '已暂停' : '已完成'}</span>}
                  {pending && <span className="chip marker">有待确认的调整</span>}
                  <span className="faint" style={{ marginLeft: 'auto' }}>截止 {label(g.deadline)}</span>
                </div>
                <h3>{g.title}</h3>
                <Bar value={p.rate} marker={p.expected} />
                <div className="row between faint" style={{ marginTop: 6 }}>
                  <span>已完成 {Math.round(p.rate * 100)}%</span>
                  <span>竖线是此刻应完成的位置</span>
                </div>
                {(() => {
                  const j = lastMention(g, state!.journals);
                  return j ? (
                    <div className="faint" style={{ marginTop: 8, paddingTop: 8, borderTop: '0.5px solid var(--line)' }}>
                      {relative(j.date, today)}复盘提到：{j.events[0] || j.summary}
                    </div>
                  ) : null;
                })()}
              </button>
            );
          })}
          <button className="btn ghost block" onClick={onCreate}><Plus size={15} />新目标</button>
        </div>
      )}
    </>
  );
}

function NewGoal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { state, today, act } = useStore();
  const [title, setTitle] = useState('');
  const [why, setWhy] = useState('');
  const [deadline, setDeadline] = useState(addMonths(today, 3));
  const [hours, setHours] = useState(state!.profile.weeklyHours || 6);
  const [deadlineType, setDeadlineType] = useState<'fixed' | 'flexible'>('fixed');
  const presets: [string, string][] = [['1 个月', addMonths(today, 1)], ['3 个月', addMonths(today, 3)], ['半年', addMonths(today, 6)], ['1 年', addMonths(today, 12)]];
  const [suggestions, setSuggestions] = useState<GoalSuggestion[] | null>(null);
  useEffect(() => {
    api<GoalSuggestion[]>('/goals/suggestions?reservePlan=1').then(setSuggestions).catch(() => setSuggestions([]));
  }, []);
  const pick = (x: GoalSuggestion) => {
    setTitle(x.title);
    setDeadlineType(x.deadlineType);
    setDeadline(addDays(today, x.weeks * 7));
  };

  const [preview, setPreview] = useState<Goal | null>(null);
  if (preview) return <Sheet title="确认计划" onClose={() => setPreview(null)}>
    <h2>{preview.title}</h2>
    <p className="muted">每周 {preview.weeklyHours} 小时 · 截止 {preview.deadline} · {preview.tasks.length} 项</p>
    {preview.tasks.map(t => <div className="row" key={t.id} style={{paddingBlock:10}}>
      <div className="grow">{t.title}<div className="muted">{t.due} · {t.estimateHours} 小时</div></div>
      <button className="link" onClick={() => setPreview({...preview,tasks:preview.tasks.filter(x=>x.id!==t.id)})}>移除</button>
    </div>)}
    {!preview.tasks.length && <p>请返回重新生成，至少保留一项任务。</p>}
    <button className="btn ghost block" onClick={()=>setPreview(null)}>返回修改</button>
    <AsyncButton className="btn block" disabled={!preview.tasks.length} onClick={async()=>{
      const saved = await act<Goal>('/goals/confirm',{body:preview});
      onCreated(saved.id);
    }}>确认执行</AsyncButton>
  </Sheet>;
  return (
    <Sheet title="设定新目标" onClose={onClose}>
      <label className="field">
        <span>你想达成什么？</span>
        <textarea className="textarea" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="越具体越好，例如“12 周后的雅思考到 7 分”" />
      </label>
      <div style={{ marginTop: -4, marginBottom: 12 }}>
        <div className="faint" style={{ marginBottom: 6 }}>{suggestions === null ? '正在根据你的情况推荐…' : suggestions.length ? '根据你的情况推荐' : ''}</div>
        <div className="stack" style={{ gap: 6 }}>
          {(suggestions || []).map((x) => (
            <button key={x.title} className="card" style={{ width: '100%', textAlign: 'left', padding: '10px 12px', background: title === x.title ? 'var(--moss-soft)' : 'var(--card)' }} onClick={() => pick(x)}>
              <div>{x.title}</div>
              <div className="faint">{x.reason}</div>
            </button>
          ))}
        </div>
      </div>
      <label className="field">
        <span>为什么想达成它（可选，有助于在你动摇时提醒你）</span>
        <input className="input" value={why} onChange={(e) => setWhy(e.target.value)} />
      </label>
      <div className="field">
        <span>这个日子能改吗？</span>
        <div className="tabs" role="radiogroup" style={{ marginBottom: 2 }}>
          <button role="radio" aria-selected={deadlineType === 'fixed'} aria-checked={deadlineType === 'fixed'} onClick={() => setDeadlineType('fixed')}>不能改（考试、比赛）</button>
          <button role="radio" aria-selected={deadlineType === 'flexible'} aria-checked={deadlineType === 'flexible'} onClick={() => setDeadlineType('flexible')}>可以调整</button>
        </div>
        <span className="faint">{deadlineType === 'fixed' ? '落后时我会帮你缩小范围、保住核心任务，而不是往后推。' : '落后时可以把截止日往后顺延。'}</span>
      </div>
      <div className="field">
        <span>{deadlineType === 'fixed' ? '考试 / 截止日期' : '计划在什么时候之前完成'}</span>
        <div className="row wrap" style={{ gap: 6 }}>
          {presets.map(([t, d]) => (
            <button key={t} className={`chip ${deadline === d ? 'moss' : ''}`} style={{ border: 0, padding: '5px 12px' }} onClick={() => setDeadline(d)}>{t}</button>
          ))}
          <input className="input" type="date" value={deadline} min={addDays(today, 1)} onChange={(e) => setDeadline(e.target.value)} style={{ width: 150, padding: '4px 8px' }} />
        </div>
      </div>
      <label className="field">
        <span>按工作忙的时候算，每周能投入多少小时：<b className="num">{hours}</b></span>
        <input type="range" min={1} max={40} value={hours} onChange={(e) => setHours(Number(e.target.value))} />
      </label>
      <AsyncButton
        className="btn block"
        busyText="正在分析你的情况并拆解目标…"
        disabled={!title.trim()}
        onClick={async () => {
          const g = await api<Goal>('/goals/preview', { body: { title, why, deadline, deadlineType, weeklyHours: hours } });
          setPreview(g);
        }}
      >
        <Sparkles size={15} />预览计划
      </AsyncButton>
    </Sheet>
  );
}

function GoalDetail({ goal: g, onBack }: { goal: Goal; onBack: () => void }) {
  const { state, today, act } = useStore();
  const p = progressOf(g, today);
  const pending = g.adjustments.find((a) => a.status === 'pending');
  const history = g.adjustments.filter((a) => a.status !== 'pending');
  const reports = state!.reports.filter((r) => r.goalId === g.id);
  const [showReport, setShowReport] = useState<Report | null>(null);
  const [adding, setAdding] = useState(false);
  const curMs = g.milestones.find((m) => today >= m.start && today <= m.end)?.id;
  const [open, setOpen] = useState<string | undefined>(curMs);
  const missed = g.tasks.filter((t) => !t.rescheduled && (t.status === 'skipped' || (t.status === 'todo' && t.due < today))).length;

  return (
    <main className="page">
      <button className="link row" style={{ gap: 4, textDecoration: 'none', color: 'var(--ink-2)', marginTop: 8 }} onClick={onBack}>
        <ArrowLeft size={16} />全部目标
      </button>
      <h1 className="page-title" style={{ fontSize: 22 }}>{g.title}</h1>
      {g.why && <p className="page-sub">因为：{g.why}</p>}
      <div className="row wrap" style={{ gap: 8, marginBottom: 4 }}>
        <span className={`chip ${g.deadlineType === 'fixed' ? 'crimson' : ''}`}>{g.deadlineType === 'fixed' ? '截止日不能改' : '截止日可以调整'}</span>
        <AsyncButton className="link" onClick={() => act(`/goals/${g.id}`, { method: 'PATCH', body: { deadlineType: g.deadlineType === 'fixed' ? 'flexible' : 'fixed' } })}>
          {g.deadlineType === 'fixed' ? '改为可以调整' : '改为不能改'}
        </AsyncButton>
      </div>

      <div className="route-card" style={{ marginTop: 8 }}>
        <div className="row between">
          <span className="faint">进度 {p.done}/{p.total} 项 · 每周 {g.weeklyHours} 小时</span>
          <span className="faint">{g.deadlineType === 'fixed' ? '考试' : '截止'} {label(g.deadline)}</span>
        </div>
        <div className="num" style={{ fontSize: 34, fontWeight: 700, margin: '4px 0' }}>{Math.round(p.rate * 100)}%</div>
        <RouteChart goal={g} today={today} />
        <div className="route-legend">
          <span><i style={{ borderColor: '#c7c7cc', borderTopStyle: 'dashed' }} />计划航线</span>
          <span><i style={{ borderColor: '#07c160' }} />实际进度</span>
        </div>
      </div>

      {pending ? (
        <AdjustmentCard goal={g} adj={pending} />
      ) : (
        g.status === 'active' && (
          <div className="card" style={{ marginTop: 12 }}>
            <div className="row">
              <Wand2 size={18} color="var(--moss)" />
              <div className="grow">
                <b>{missed ? `有 ${missed} 项任务没跟上` : '计划进行顺利'}</b>
                <div className="faint">{missed ? '我会结合你的生活记录分析原因，再提出调整方案' : '如果觉得节奏不合适，也可以主动调整'}</div>
              </div>
            </div>
            <div style={{ marginTop: 10 }}>
              <AsyncButton className={missed ? 'btn small' : 'btn small ghost'} busyText="正在分析…" onClick={() => act(`/goals/${g.id}/diagnose`, { method: 'POST' })}>
                分析原因并调整计划
              </AsyncButton>
            </div>
          </div>
        )
      )}

      <Factors goalId={g.id} />

      <h2 className="section">可行性分析</h2>
      <div className="card">
        <div className="score-dial">
          <Ring value={g.feasibility.score} label="可行性" />
          <div className="grow">
            <b>{g.feasibility.verdict}</b>
            <div className="faint">基于你的背景、可投入时间和同类目标的经验估算</div>
          </div>
        </div>
        <FeasList title="有利条件" items={g.feasibility.strengths} />
        <FeasList title="需要补足" items={g.feasibility.gaps} />
        <FeasList title="风险" items={g.feasibility.risks} />
      </div>

      <h2 className="section">
        航点与任务
        <button className="link" onClick={() => setAdding(true)}>添加任务</button>
      </h2>
      <div className="waypoints">
        {g.milestones.map((m) => {
          const ts = g.tasks.filter((t) => t.milestoneId === m.id);
          const done = ts.filter((t) => t.status === 'done').length;
          const cls = today > m.end ? 'past' : today >= m.start ? 'now' : '';
          return (
            <div key={m.id} className={`wp ${cls}`}>
              <button style={{ background: 'none', border: 0, padding: 0, textAlign: 'left', width: '100%' }} onClick={() => setOpen(open === m.id ? undefined : m.id)} aria-expanded={open === m.id}>
                <h4>{m.title}</h4>
                <div className="faint">{label(m.start)} – {label(m.end)}{ts.length ? ` · ${done}/${ts.length} 项` : ' · 推进中滚动规划'}</div>
              </button>
              {open === m.id && ts.length > 0 && (
                <div className="card" style={{ padding: '2px 14px', marginTop: 8 }}>
                  {ts.map((t) => <TaskRow key={t.id} t={t} />)}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {history.length > 0 && (
        <>
          <h2 className="section">航线修正记录</h2>
          <div className="stack">
            {history.map((a) => (
              <div key={a.id} className="card">
                <div className="row between">
                  <span className="cause">{CAUSE_TEXT[a.diagnosis.cause]}</span>
                  <span className="faint">{label(a.createdAt.slice(0, 10))} · {a.status === 'accepted' ? '已采纳' : '未采纳'}</span>
                </div>
                <div>{a.proposal.summary}</div>
              </div>
            ))}
          </div>
        </>
      )}

      <h2 className="section">
        阶段总结
        <AsyncButton className="link" busyText="生成中…" onClick={async () => setShowReport(await act<Report>(`/goals/${g.id}/report`, { method: 'POST' }))}>
          生成总结
        </AsyncButton>
      </h2>
      {reports.length ? (
        <div className="stack">
          {reports.map((r) => (
            <button key={r.id} className="card row" style={{ width: '100%', textAlign: 'left' }} onClick={() => setShowReport(r)}>
              <FileText size={18} color="var(--moss)" />
              <div className="grow">
                <b>{label(r.from)} – {label(r.to)}</b>
                <div className="faint">完成率 {Math.round(r.completionRate * 100)}% · {r.gap}</div>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <p className="faint">每到一个阶段结束，我会提醒你做一次阶段总结，也可以随时手动生成。</p>
      )}

      <div className="row" style={{ marginTop: 28 }}>
        <AsyncButton className="btn small ghost" onClick={() => act(`/goals/${g.id}`, { method: 'PATCH', body: { status: g.status === 'paused' ? 'active' : 'paused' } })}>
          {g.status === 'paused' ? <><Play size={14} />恢复目标</> : <><Pause size={14} />暂停目标</>}
        </AsyncButton>
        <AsyncButton className="btn small ghost" onClick={() => act(`/goals/${g.id}`, { method: 'PATCH', body: { status: 'done' } })}>
          <Check size={14} />标记达成
        </AsyncButton>
        <AsyncButton
          className="btn small danger"
          onClick={async () => {
            if (!confirm(`删除目标「${g.title}」及其所有任务和报告？此操作无法撤销。`)) return;
            await act(`/goals/${g.id}`, { method: 'DELETE' });
            onBack();
          }}
        >
          <Trash2 size={14} />删除
        </AsyncButton>
      </div>

      {showReport && <ReportSheet report={showReport} goal={g} onClose={() => setShowReport(null)} />}
      {adding && <AddTask goal={g} onClose={() => setAdding(false)} />}
    </main>
  );
}

function FeasList({ title, items }: { title: string; items: string[] }) {
  if (!items?.length) return null;
  return (
    <div style={{ marginTop: 12 }}>
      <div className="faint">{title}</div>
      <ul className="dots">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>
    </div>
  );
}

function TaskRow({ t }: { t: Task }) {
  const { today, act, state } = useStore();
  const journal = t.evidence ? state!.journals.find((j) => j.id === t.evidence) : undefined;
  const set = (status: Task['status']) => act(`/goals/${t.goalId}/tasks/${t.id}`, { method: 'PATCH', body: { status } });
  const late = t.status === 'todo' && t.due < today;
  return (
    <div className={`task ${t.status === 'done' ? 'is-done' : ''}`}>
      <button className={`check ${t.status}`} aria-label={t.status === 'done' ? '标记为未完成' : '标记为完成'} onClick={() => set(t.status === 'done' ? 'todo' : 'done')}>
        {t.status === 'done' && <Check size={14} strokeWidth={3} />}
      </button>
      <div className="grow">
        <div className="t-title">{t.title}</div>
        <div className="t-meta">
          <span className={late ? 'overdue' : ''}>{relative(t.due, today)}</span>
          <span>{t.estimateHours} 小时</span>
          {t.status === 'skipped' && <span>{t.dropped ? '已移出计划' : t.rescheduled ? '已重新安排' : '已跳过'}</span>}
          {journal && <span style={{ color: 'var(--sky)' }}>来自 {label(journal.date)} 的复盘</span>}
        </div>
        {t.reason && t.status !== 'done' && (
          <div className="row wrap" style={{ gap: 4, marginTop: 6 }}>
            <span className="faint">没做的原因：</span>
            <select
              className="chip marker"
              style={{ border: 0, appearance: 'auto' }}
              value={t.reason}
              aria-label="修改没做的原因"
              onChange={(e) => act(`/goals/${t.goalId}/tasks/${t.id}/reason`, { body: { reason: e.target.value } })}
            >
              {(Object.keys(REASON_TEXT) as BlockReason[]).map((r) => <option key={r} value={r}>{REASON_TEXT[r]}</option>)}
            </select>
            {t.reasonNote && <span className="faint">“{t.reasonNote}”</span>}
          </div>
        )}
      </div>
    </div>
  );
}

/** 最近几周哪些生活因素影响了这个目标（来自记录） */
function Factors({ goalId }: { goalId: string }) {
  const { state } = useStore();
  const [items, setItems] = useState<{ label: string; detail: string }[]>([]);
  useEffect(() => {
    api<{ label: string; detail: string }[]>(`/goals/${goalId}/factors`).then(setItems).catch(() => setItems([]));
  }, [goalId, state?.journals.length]);
  if (!items.length) return null;
  return (
    <>
      <h2 className="section">影响因素<small>来自近四周的复盘</small></h2>
      <div className="card" style={{ padding: '4px 16px' }}>
        {items.map((f) => (
          <div key={f.label} className="row between" style={{ padding: '10px 0', borderBottom: '0.5px solid var(--line)' }}>
            <span>{f.label}</span>
            <span className="faint" style={{ textAlign: 'right' }}>{f.detail}</span>
          </div>
        ))}
      </div>
    </>
  );
}

function AdjustmentCard({ goal, adj }: { goal: Goal; adj: Adjustment }) {
  const { act } = useStore();
  return (
    <section className="adjust" style={{ marginTop: 12 }} aria-label="计划调整建议">
      <div className="ai-tag"><Sparkles size={12} /> 诊断结果 · {adj.trigger}</div>
      <span className="cause">主要原因：{CAUSE_TEXT[adj.diagnosis.cause]}</span>
      <p style={{ margin: '0 0 8px' }}>{adj.diagnosis.explanation}</p>
      <details>
        <summary className="faint" style={{ cursor: 'pointer' }}>依据</summary>
        <ul className="dots faint">{adj.diagnosis.evidence.map((e, i) => <li key={i}>{e}</li>)}</ul>
      </details>
      <h4 style={{ marginTop: 14 }}>{adj.proposal.summary}</h4>
      <ul className="dots">{adj.proposal.changes.map((c, i) => <li key={i}>{c}</li>)}</ul>
      {adj.proposal.addTasks.length > 0 && (
        <p className="faint" style={{ margin: '8px 0 0' }}>将重新安排 {adj.proposal.addTasks.length} 项任务{adj.proposal.removeTaskIds.length ? `，替换 ${adj.proposal.removeTaskIds.length} 项未完成任务` : ''}。</p>
      )}
      <div className="row" style={{ marginTop: 14 }}>
        <AsyncButton className="btn" onClick={() => act(`/goals/${goal.id}/adjustments/${adj.id}`, { body: { accept: true } })}>
          采纳调整
        </AsyncButton>
        <AsyncButton className="btn ghost" onClick={() => act(`/goals/${goal.id}/adjustments/${adj.id}`, { body: { accept: false } })}>
          保持原计划
        </AsyncButton>
      </div>
    </section>
  );
}

function AddTask({ goal, onClose }: { goal: Goal; onClose: () => void }) {
  const { today, act } = useStore();
  const [title, setTitle] = useState('');
  const [due, setDue] = useState(today);
  const [hours, setHours] = useState(1);
  return (
    <Sheet title="添加任务" onClose={onClose}>
      <label className="field"><span>任务</span><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="动词开头，例如“完成 3 道动态规划题”" /></label>
      <div className="grid2">
        <label className="field"><span>日期</span><input className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} /></label>
        <label className="field"><span>预计小时</span><input className="input" type="number" step={0.5} min={0.5} value={hours} onChange={(e) => setHours(Number(e.target.value))} /></label>
      </div>
      <AsyncButton className="btn block" disabled={!title.trim()} onClick={async () => { await act(`/goals/${goal.id}/tasks`, { body: { title, due, estimateHours: hours } }); onClose(); }}>
        添加
      </AsyncButton>
    </Sheet>
  );
}

function ReportSheet({ report: r, goal, onClose }: { report: Report; goal: Goal; onClose: () => void }) {
  return (
    <Sheet title="阶段总结" onClose={onClose}>
      <div className="report">
        <p className="faint" style={{ marginTop: -8 }}>{goal.title} · {label(r.from)} – {label(r.to)}</p>
        <div className="metric-grid">
          <div className="metric"><span>期间完成率（按原计划）</span><b className="num">{Math.round(r.completionRate * 100)}%</b><span>{r.doneCount}/{r.totalCount} 项</span></div>
          <div className="metric">
            <span>整体进度{r.adjustedCount ? '（按调整后的计划）' : ''}</span>
            <b className="num">{r.overallRate !== undefined ? `${Math.round(r.overallRate * 100)}%` : '—'}</b>
            <span>此时应完成 {Math.round(r.expectedRate * 100)}%</span>
          </div>
        </div>
        <h4>与预期的差距</h4>
        <p style={{ margin: 0 }}>{r.gap}</p>
        <h4>已取得的成果</h4>
        {r.achievements.length ? <ul className="dots">{r.achievements.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="faint">这段时间还没有完成的任务。</p>}
        <h4>主要障碍</h4>
        <ul className="dots">{r.obstacles.map((x, i) => <li key={i}>{x}</li>)}</ul>
        <h4>下一阶段建议</h4>
        <ul className="dots">{r.suggestions.map((x, i) => <li key={i}>{x}</li>)}</ul>
        {r.quotes && r.quotes.length > 0 && (
          <>
            <h4>这段时间你在复盘里说</h4>
            {r.quotes.map((q, i) => (
              <p key={i} className="muted" style={{ margin: '4px 0' }}>“{q.text}” <span className="faint">— {label(q.date)}</span></p>
            ))}
          </>
        )}
      </div>
    </Sheet>
  );
}

function Reports() {
  const { state } = useStore();
  const [show, setShow] = useState<Report | null>(null);
  const goals = new Map(state!.goals.map((g) => [g.id, g]));
  if (!state!.reports.length) return <Empty title="还没有阶段总结"><p>在目标详情里点击“生成总结”，或者等阶段结束时我来提醒你。</p></Empty>;
  return (
    <div className="stack">
      {state!.reports.map((r) => (
        <button key={r.id} className="card" style={{ width: '100%', textAlign: 'left' }} onClick={() => setShow(r)}>
          <b>{goals.get(r.goalId)?.title}</b>
          <div className="faint">{label(r.from)} – {label(r.to)} · 完成率 {Math.round(r.completionRate * 100)}%</div>
          <div style={{ marginTop: 4 }}>{r.gap}</div>
        </button>
      ))}
      {show && goals.get(show.goalId) && <ReportSheet report={show} goal={goals.get(show.goalId)!} onClose={() => setShow(null)} />}
    </div>
  );
}

// ---------------- 习惯 ----------------

function Habits({ focusId }: { focusId?: string }) {
  const { state, today, act } = useStore();
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | undefined>(focusId);
  const habit = state!.habits.find((h) => h.id === openId);

  return (
    <>
      <p className="muted" style={{ marginTop: 0 }}>我不只记录你有没有做到，还会结合作息和日记分析为什么没做到，帮你把习惯重新设计得更容易坚持。</p>
      {state!.habits.length === 0 ? (
        <Empty title="还没有习惯"><p>从一个很小的习惯开始，例如“睡前读 10 分钟书”。</p></Empty>
      ) : (
        <div className="stack">
          {state!.habits.map((h) => {
            const days = Array.from({ length: 14 }, (_, i) => addDays(today, i - 13));
            const done = h.logs.filter((l) => l.done && days.includes(l.date)).length;
            return (
              <button key={h.id} className="card" style={{ width: '100%', textAlign: 'left' }} onClick={() => setOpenId(h.id)}>
                <div className="row between">
                  <b>{h.title}</b>
                  <span className="faint">近 14 天 {done} 次</span>
                </div>
                <div className="dots7" style={{ marginTop: 8 }}>
                  {days.map((d) => {
                    const l = h.logs.find((x) => x.date === d);
                    return <i key={d} title={`${label(d)}：${l ? (l.done ? '完成' : '未完成') : '未记录'}`} className={l ? (l.done ? 'ok' : 'no') : ''} style={{ width: 14, height: 14 }} />;
                  })}
                </div>
              </button>
            );
          })}
        </div>
      )}
      <button className="btn ghost block" style={{ marginTop: 12 }} onClick={() => setAdding(true)}><Plus size={15} />新习惯</button>
      {habit && <HabitSheet habit={habit} onClose={() => setOpenId(undefined)} />}
      {adding && <NewHabit onClose={() => setAdding(false)} />}
    </>
  );
}

function HabitSheet({ habit: h, onClose }: { habit: Habit; onClose: () => void }) {
  const { state, today, act } = useStore();
  const log = h.logs.find((l) => l.date === today);
  const [value, setValue] = useState(log?.value || '');
  const recent = useMemo(() => [...h.logs].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 7), [h.logs]);
  const latest = h.redesigns[0];
  return (
    <Sheet title={h.title} onClose={onClose}>
      <p className="faint" style={{ marginTop: -8 }}>触发场景：{h.cue || '未设置'} · 标准：{h.target || '完成即可'}</p>
      <div className="card">
        <b>今天</b>
        <div className="row" style={{ marginTop: 8 }}>
          <input className="input grow" value={value} onChange={(e) => setValue(e.target.value)} placeholder="实际情况（可选），例如 07:40" />
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <AsyncButton className={log?.done ? 'btn small' : 'btn small ghost'} onClick={() => act(`/habits/${h.id}/log`, { body: { date: today, done: true, value } })}>做到了</AsyncButton>
          <AsyncButton className={log && !log.done ? 'btn small' : 'btn small ghost'} onClick={() => act(`/habits/${h.id}/log`, { body: { date: today, done: false, value } })}>没做到</AsyncButton>
        </div>
      </div>

      <h2 className="section">最近记录</h2>
      {recent.length ? (
        <ul className="plain">
          {recent.map((l) => (
            <li key={l.date} className="row between" style={{ padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
              <span>{label(l.date)}</span>
              <span className={l.done ? '' : 'overdue'}>
                {l.done ? '做到了' : '没做到'}{l.value ? ` · ${l.value}` : ''}
                {l.source === 'journal' && <span className="faint"> · 来自复盘</span>}
                {(() => {
                  const j = state!.journals.find((x) => x.date === l.date);
                  return j ? <span className="faint" style={{ display: 'block', textAlign: 'right' }}>当天{MOOD_TEXT[j.mood]} · 压力 {j.stress}/5</span> : null;
                })()}
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="faint">还没有记录。</p>}

      <h2 className="section">重新设计</h2>
      {latest ? (
        <div className="adjust">
          <div className="ai-tag"><Sparkles size={12} /> {label(latest.at.slice(0, 10))} 的分析</div>
          <ul className="dots muted">{latest.analysis.map((x, i) => <li key={i}>{x}</li>)}</ul>
          <h4 style={{ marginTop: 12 }}>新的方案</h4>
          <ul className="dots">{latest.plan.map((x, i) => <li key={i}>{x}</li>)}</ul>
          {(latest.newTarget || latest.newCue) && (
            <div className="card" style={{ marginTop: 12, background: 'var(--paper)' }}>
              <div className="faint">采用后，这个习惯会变成</div>
              {latest.newTitle && <div>习惯：{latest.newTitle}</div>}
              {latest.newTarget && <div>标准：{latest.newTarget}</div>}
              {latest.newCue && <div>触发：{latest.newCue}</div>}
              <div style={{ marginTop: 10 }}>
                {latest.appliedAt ? (
                  <span className="chip moss">已于 {label(latest.appliedAt.slice(0, 10))} 采用</span>
                ) : (
                  <AsyncButton className="btn small" onClick={() => act(`/habits/${h.id}/redesign/apply`, { method: 'POST' })}>采用这个方案</AsyncButton>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        <p className="faint">连续做不到时，与其加更多提醒，不如把习惯设计得更容易做到。</p>
      )}
      <div className="row" style={{ marginTop: 12 }}>
        <AsyncButton className="btn small" busyText="分析中…" onClick={() => act(`/habits/${h.id}/redesign`, { method: 'POST' })}>
          <Wand2 size={14} />{latest ? '再分析一次' : '分析并重新设计'}
        </AsyncButton>
        <AsyncButton className="btn small danger" onClick={async () => { if (confirm(`删除习惯「${h.title}」？`)) { await act(`/habits/${h.id}`, { method: 'DELETE' }); onClose(); } }}>
          <Trash2 size={14} />删除
        </AsyncButton>
      </div>
    </Sheet>
  );
}

function NewHabit({ onClose }: { onClose: () => void }) {
  const { act } = useStore();
  const [f, setF] = useState({ title: '', cue: '', target: '' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Sheet title="新习惯" onClose={onClose}>
      <label className="field"><span>习惯</span><input className="input" value={f.title} onChange={set('title')} placeholder="例如：早上 7:00 起床" /></label>
      <label className="field"><span>在什么时候做（绑定一个已有的固定行为）</span><input className="input" value={f.cue} onChange={set('cue')} placeholder="例如：刷完牙之后" /></label>
      <label className="field"><span>怎样算做到</span><input className="input" value={f.target} onChange={set('target')} placeholder="例如：07:00 前起床" /></label>
      <AsyncButton className="btn block" disabled={!f.title.trim()} onClick={async () => { await act('/habits', { body: f }); onClose(); }}>创建</AsyncButton>
    </Sheet>
  );
}
