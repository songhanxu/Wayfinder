import { Sparkles, Check, Minus, ChevronRight, Mic, X } from 'lucide-react';
import type { Goal, Habit, Insight, Task } from '../lib/types';
import { useStore } from '../lib/api';
import { addDays, diffDays, label, relative, weekday, weekStart } from '../lib/date';
import type { Nav } from '../App';
import { AsyncButton, Empty } from '../components/ui';

function greeting() {
  const h = new Date().getHours();
  return h < 6 ? '夜深了' : h < 11 ? '早上好' : h < 14 ? '中午好' : h < 18 ? '下午好' : '晚上好';
}

type WeekTask = Task & { goalTitle: string };

export default function Today({ nav }: { nav: Nav }) {
  const { state, today, act } = useStore();
  const s = state!;
  const active = s.goals.filter((g) => g.status === 'active');
  const focusGoal = active.find((g) => g.horizon !== 'long' && g.tasks.length) || active[0];
  const insights = s.insights.filter((i) => i.status === 'new');
  const recorded = s.journals.some((j) => j.date === today);

  const onAction = (i: Insight) => {
    const a = i.action!;
    if (a.type === 'replan' || a.type === 'report') nav.go('goals', { goalId: a.targetId });
    else if (a.type === 'habit_redesign') nav.go('goals', { habitId: a.targetId });
    else nav.go('journal', { startChat: true });
  };

  return (
    <main className="page">
      <p className="faint" style={{ margin: '8px 0 0' }}>{label(today)} · {weekday(today)}</p>
      <h1 className="greet">{greeting()}，{s.profile.name || '朋友'}</h1>

      {active.length ? (
        <WeekCard goals={active} focus={focusGoal} nav={nav} />
      ) : (
        <Empty title="还没有目标">
          <p>告诉我你正在准备的事，比如一场考试。我会排出每周做得到的计划，落后时帮你重新调整。</p>
          <button className="btn small" onClick={() => nav.go('goals')}>设定第一个目标</button>
        </Empty>
      )}

      {!recorded && active.length > 0 && (
        <button className="card row" style={{ width: '100%', marginTop: 12, textAlign: 'left' }} onClick={() => nav.go('journal', { startChat: true })}>
          <Mic size={20} color="var(--moss)" />
          <div className="grow">
            <b>花两分钟说说今天</b>
            <div className="faint">做了什么、忙不忙，我会帮你同步进度，不用手动打勾</div>
          </div>
          <ChevronRight size={18} color="var(--ink-3)" />
        </button>
      )}

      {insights.length > 0 && (
        <>
          <h2 className="section">
            路书发现
            <small>{insights.length} 条待处理</small>
          </h2>
          <div className="stack">
            {insights.slice(0, 5).map((i) => (
              <article key={i.id} className={`insight ${i.severity}`}>
                <div className="ai-tag"><Sparkles size={12} /> 主动发现 · {relative((i.updatedAt || i.createdAt).slice(0, 10), today)}</div>
                <h4>{i.title}</h4>
                <p>{i.body}</p>
                {i.evidence.length > 0 && (
                  <details>
                    <summary>依据（{i.evidence.length} 条记录）</summary>
                    <ul className="dots">{i.evidence.map((e, k) => <li key={k}>{e}</li>)}</ul>
                  </details>
                )}
                <div className="row" style={{ marginTop: 10 }}>
                  {i.action && <button className="btn small" onClick={() => onAction(i)}>{i.action.label}</button>}
                  <AsyncButton className="btn small ghost" onClick={() => act(`/insights/${i.id}`, { method: 'PATCH', body: { status: 'dismissed' } })}>
                    {i.action ? '暂时忽略' : '知道了'}
                  </AsyncButton>
                </div>
              </article>
            ))}
          </div>
        </>
      )}

      {s.habits.length > 0 && <HabitStrip nav={nav} />}
    </main>
  );
}

/** 首页只看这一周：做得到什么、今天先做哪一件。整体进度和偏差放在目标详情里 */
function WeekCard({ goals, focus: fallback, nav }: { goals: Goal[]; focus?: Goal; nav: Nav }) {
  const { today, act } = useStore();
  const ws = weekStart(today);
  const we = addDays(ws, 6);
  const all: WeekTask[] = goals
    .flatMap((g) => g.tasks.filter((t) => !t.rescheduled).map((t) => ({ ...t, goalTitle: g.title })))
    .sort((a, b) => a.due.localeCompare(b.due));
  const tasks = all.filter(t => t.due >= ws && t.due <= we);
  const done = tasks.filter((t) => t.status === 'done').length;
  const open = all.filter((t) => t.status === 'todo');
  const next = open.find((t) => t.due <= today) || open[0];
  const focus = goals.find(g => g.id === next?.goalId) ?? fallback;
  const rest = all.filter(t => t !== next && t.due <= we && (t.due >= ws || t.status === 'todo'));
  const multi = goals.length > 1;
  const daysLeft = focus ? diffDays(focus.deadline, today) : 0;

  const setTask = (t: Task, status: Task['status']) => act(`/goals/${t.goalId}/tasks/${t.id}`, { method: 'PATCH', body: { status } });

  return (
    <section className="route-card" aria-label="本周计划">
      {focus && (
        <button className="row between" style={{ width: '100%', background: 'none', border: 0, padding: 0, textAlign: 'left' }} onClick={() => nav.go('goals', { goalId: focus.id })}>
          <span className="grow">
            <span className="faint">{focus.title}</span>
            <h3 style={{ margin: '2px 0 0' }}>
              {daysLeft > 0 ? `距离${focus.deadlineType === 'fixed' ? '考试' : '截止'}还有 ${daysLeft} 天` : daysLeft === 0 ? '就是今天' : '已经过了截止日'}
            </h3>
          </span>
          <ChevronRight size={18} color="var(--ink-3)" />
        </button>
      )}

      <div className="row between" style={{ marginTop: 14 }}>
        <b>本周</b>
        <span className="faint">{tasks.length ? `完成 ${done}/${tasks.length} 项` : '本周没有安排'}</span>
      </div>

      {next ? (
        <div className="task" style={{ borderBottom: 0, paddingBottom: 4 }}>
          <button className="check" aria-label={`完成：${next.title}`} onClick={() => setTask(next, 'done')} />
          <div className="grow">
            <div className="faint">{next.due <= today ? "今天先做这一件" : `下一件 · ${label(next.due)}`}</div>
            <div className="t-title" style={{ fontSize: 17, fontWeight: 600 }}>{next.title}</div>
            <div className="t-meta">
              <span>{next.estimateHours} 小时</span>
              <span>{next.due < today ? `原定${relative(next.due, today)}` : relative(next.due, today)}</span>
              {multi && <span>{next.goalTitle}</span>}
            </div>
            {next.estimateHours >= 0.5 && (focus?.deadlineType !== 'fixed' || focus.deadline >= today) &&
              <AsyncButton className="btn small ghost" onClick={()=>act('/goals/'+next.goalId+'/tasks/'+next.id+'/split',{body:{hours:next.estimateHours}})}>先做 15 分钟</AsyncButton>}
          </div>
        </div>
      ) : tasks.length ? (
        <p className="muted" style={{ margin: '10px 0 0' }}>{tasks.some(t=>t.status==='skipped') ? '本周有跳过的行动，请核对是否要调整。' : '本周任务已完成，可以休息一下。'}</p>
      ) : null}

      {rest.length > 0 && (
        <details style={{ marginTop: 6 }}>
          <summary className="faint" style={{ cursor: 'pointer' }}>其他安排和积压 · {rest.length} 项</summary>
          {rest.map((t) => (
            <div key={t.id} className={`task ${t.status === 'done' ? 'is-done' : ''}`}>
              <button className={`check ${t.status}`} aria-label={t.status === 'done' ? '标记为未完成' : '标记为完成'} onClick={() => setTask(t, t.status === 'done' ? 'todo' : 'done')}>
                {t.status === 'done' && <Check size={14} strokeWidth={3} />}
              </button>
              <div className="grow">
                <div className="t-title">{t.title}</div>
                <div className="t-meta">
                  <span>{relative(t.due, today)}</span>
                  <span>{t.estimateHours} 小时</span>
                  {t.evidence && <span style={{ color: 'var(--sky)' }}>由日记自动识别</span>}
                  {multi && <span>{t.goalTitle}</span>}
                </div>
              </div>
              {t.status === 'todo' && (
                <button className="link" style={{ color: 'var(--ink-3)' }} onClick={() => setTask(t, 'skipped')} aria-label="这周不做了">
                  <Minus size={14} />
                </button>
              )}
            </div>
          ))}
        </details>
      )}
    </section>
  );
}

/** 习惯打卡三态：未记录 → 做到了 → 没做到 → 未记录。“没做到”也要能一键记下，系统才知道该帮你调整 */
function nextHabitState(h: Habit, today: string): boolean | null {
  const log = h.logs.find((l) => l.date === today);
  if (!log) return true;
  return log.done ? false : null;
}

function HabitStrip({ nav }: { nav: Nav }) {
  const { state, today, act } = useStore();
  const habits = state!.habits.filter(h=>!h.weekdays || h.weekdays.includes(diffDays(today,weekStart(today))+1));
  if (!habits.length) return null;
  return (
    <>
      <h2 className="section">
        今日习惯
        <small>点一下做到，再点一下没做到</small>
      </h2>
      <div className="card" style={{ padding: '4px 16px' }}>
        {habits.map((h) => {
          const log = h.logs.find((l) => l.date === today);
          const last7 = Array.from({ length: 7 }, (_, i) => h.logs.find((l) => l.date === addDays(today, i - 6)));
          const status = !log ? '未记录' : log.done ? '做到了' : '没做到';
          return (
            <div key={h.id} className="habit-row">
              <button
                className={`check ${log?.done ? 'done' : log ? 'missed' : ''}`}
                aria-label={`${h.title}：${status}，点击切换`}
                onClick={() => act(`/habits/${h.id}/log`, { body: { date: today, done: nextHabitState(h, today) } })}
              >
                {log?.done && <Check size={14} strokeWidth={3} />}
                {log && !log.done && <X size={13} strokeWidth={3} />}
              </button>
              <button className="grow" style={{ background: 'none', border: 0, padding: 0, textAlign: 'left' }} onClick={() => nav.go('goals', { habitId: h.id })}>
                <div>{h.title}</div>
                <div className="faint">{h.cue}</div>
              </button>
              <div className="dots7" aria-label="最近 7 天">
                {last7.map((l, i) => <i key={i} className={l ? (l.done ? 'ok' : 'no') : ''} />)}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
