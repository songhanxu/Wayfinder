// 主动式 Agent：基于真实记录发现问题（进度落后、行为规律、习惯失败），
// 诊断原因并提出调整方案，由用户确认后执行。所有结论都附带可追溯的证据。

import type { Adjustment, DiagnosisCause, Goal, Habit, HabitRedesign, Insight, JournalEntry, Report, Task } from '../../src/lib/types.ts';
import { dailyLimit, due, scheduledFindings } from './schedule.ts';
import { addDays, diffDays, fmt, label, today, weekStart } from '../../src/lib/date.ts';
import { chatJSON } from '../llm.ts';
import { db, now, uid, userContext } from '../db.ts';
import { bedMinutes, clamp, countHits } from '../text.ts';
import { alignPlan, describe, remember, revision } from './changes.ts';
import { feedback } from './feedback.ts';
import { goalProgress } from './goal.ts';
import { REASON_TEXT } from './patterns.ts';

const recentJournals = (days: number, at = today()) => db().journals.filter((j) => diffDays(at, j.date) >= 0 && diffDays(at, j.date) < days);

const isMissed = (t: Task, at: string) => t.status === 'skipped' || (t.status === 'todo' && t.due < at);

function weeklyRates(g: Goal, weeks: number, at = today()) {
  const out: { week: string; due: number; done: number }[] = [];
  const cur = weekStart(at);
  for (let i = weeks; i >= 1; i--) {
    const ws = addDays(cur, -7 * i);
    const we = addDays(ws, 6);
    const due = g.tasks.filter((t) => !t.rescheduled && t.due >= ws && t.due <= we);
    out.push({ week: ws, due: due.length, done: due.filter((t) => t.status === 'done').length });
  }
  return out;
}

// ---------------- 扫描 ----------------

export function catchUp(clock=new Date()) {
  const s=db();
  return s.profile.permissions.proactive && due(s.meta.lastScan,clock) ? scan(clock) : [];
}

export function scan(clock=new Date()): Insight[] {
  const s = db();
  if (!s.profile.permissions.proactive) {
    for (const i of s.insights) if (i.status==='new') i.status='expired';
    return [];
  }
  const at = fmt(clock);
  const found: Omit<Insight, 'id' | 'createdAt' | 'status'>[] = [];

  for (const g of s.goals.filter((x) => x.status === 'active')) {
    const p = goalProgress(g, at);
    const pending = g.adjustments.some((a) => a.status === 'pending');

    const result=feedback(g,at);
    const followUp=!pending && g.deadline>=at && (result.elapsed<0 || result.elapsed>=7)
      && (result.strategy!=='keep' || (result.delta!==null && result.delta>0 && result.elapsed<14));
    if (followUp) {
      const keep=result.strategy==='keep';
      const evidence=[...result.evidence];
      if (!keep) {
        const missed=g.tasks.filter(t=>!t.rescheduled && t.due>=addDays(at,-21) && t.due<at && isMissed(t,at));
        const proposal=buildProposal(g,result.strategy==='split'?'too_hard':'no_time',missed,result.recent.hours,at,result.capacity);
        const draft=structuredClone(g);
        applyProposal(draft,proposal,at);
        const details=describe(g,draft).split('\n').slice(1);
        if (details.length) evidence.push('试排预览（未执行）',...details.slice(0,3));
      }
      found.push({
        key:'progress:'+g.id+':'+(keep?'stable':'risk'), kind:keep?'nudge':'goal_risk',
        severity:keep?'info':'warn', title:'「'+g.title+'」'+(keep?'调整后有进展':'这周的计划需要调整吗？'),
        body:result.advice, evidence,
        action:keep?undefined:{type:'replan',targetId:g.id,label:'查看调整建议'},
      });
    }

    // 1) 连续两周完成率不足一半
    const rates = weeklyRates(g, 2, at);
    const bad = rates.filter((r) => r.due > 0 && r.done / r.due < 0.5);
    if (bad.length === 2 && !pending && !followUp && (result.elapsed<0 || result.elapsed>=7)) {
      found.push({
        key: `streak:${g.id}`,
        kind: 'goal_risk',
        severity: 'alert',
        title: `「${g.title}」连续两周没跟上计划`,
        body: `过去两周计划了 ${rates[0].due + rates[1].due} 项任务，完成 ${rates[0].done + rates[1].done} 项。与其继续硬撑，不如先找到原因：是任务太难、时间不够，还是目标本身有了变化？`,
        evidence: rates.map((r) => `${label(r.week)} 那周：完成 ${r.done}/${r.due}`),
        action: { type: 'replan', targetId: g.id, label: '分析原因并调整计划' },
      });
    }

    // 2) 按近 4 周速度推算，能否按时完成
    const done4 = g.tasks.filter((t) => t.status === 'done' && t.doneAt && diffDays(at, t.doneAt) < 28).length;
    const remaining = g.tasks.filter((t) => !t.rescheduled && t.status !== 'done').length;
    const daysLeft = diffDays(g.deadline, at);
    const ageDays = diffDays(at, g.createdAt.slice(0, 10));
    if (!followUp && (result.elapsed<0 || result.elapsed>=7) && remaining > 0 && ageDays >= 14 && daysLeft > 0) {
      const perDay = done4 / Math.min(28, Math.max(ageDays, 1));
      const need = perDay > 0 ? Math.ceil(remaining / perDay) : Infinity;
      if (need > daysLeft * 1.1) {
        const eta = Number.isFinite(need) ? label(addDays(at, need)) : '无法估计';
        found.push({
          key: `eta:${g.id}`,
          kind: 'goal_risk',
          severity: p.rate < p.expected - 0.2 ? 'alert' : 'warn',
          title: `按最近的节奏，「${g.title}」可能无法按时完成`,
          body: `距离截止日还有 ${daysLeft} 天，目前完成了 ${Math.round(p.rate * 100)}%（按计划此时应完成 ${Math.round(p.expected * 100)}%）。按最近四周的速度推算，预计 ${eta} 才能完成。需要重新调整计划吗？`,
          evidence: [`近 4 周完成 ${done4} 项任务`, `剩余 ${remaining} 项`, `截止日 ${label(g.deadline)}`],
          action: pending ? undefined : { type: 'replan', targetId: g.id, label: '重新调整计划' },
        });
      }
    }

    // 3) 里程碑临近
    for (const m of g.milestones) {
      const left = diffDays(m.end, at);
      const open = g.tasks.filter((t) => !t.rescheduled && t.milestoneId === m.id && t.status !== 'done').length;
      if (left >= 0 && left <= 10 && open >= 2) {
        found.push({
          key: `milestone:${m.id}`,
          kind: 'milestone',
          severity: 'info',
          title: `阶段「${m.title}」还有 ${left} 天结束`,
          body: `这个阶段还有 ${open} 项任务没完成。阶段结束时我会帮你做一份阶段总结，看看哪些已经做到、差距在哪里。`,
          evidence: [`阶段时间：${label(m.start)} – ${label(m.end)}`],
          action: { type: 'report', targetId: g.id, label: '提前做阶段总结' },
        });
      }
    }
  }

  // 4) 生活规律：压力大 → 晚睡
  if (s.profile.permissions.useJournal) {
    const js = recentJournals(28, at);
    const stressed = js.filter((j) => j.stress >= 4);
    const stressedLate = stressed.filter((j) => j.sleep?.late);
    const calm = js.filter((j) => j.stress < 4);
    const calmLate = calm.filter((j) => j.sleep?.late);
    if (stressed.length >= 4 && stressedLate.length >= 3 && stressedLate.length / stressed.length >= 0.6 && (calm.length === 0 || calmLate.length / calm.length < 0.4)) {
      found.push({
        key: 'pattern:stress-sleep',
        kind: 'pattern',
        severity: 'warn',
        title: '压力大的日子，你更容易晚睡',
        body: `最近四周你有 ${stressed.length} 次提到压力较大，其中 ${stressedLate.length} 次伴随着晚睡；压力不大的 ${calm.length} 天里，晚睡只有 ${calmLate.length} 次。可以试着给高压日安排一个固定的“收工仪式”，看看是否有改善。`,
        evidence: stressedLate.slice(0, 5).map((j) => `${label(j.date)}：压力 ${j.stress}/5，${j.sleep?.bedtime ? j.sleep.bedtime + ' 入睡' : '晚睡'}`),
        action: { type: 'journal', label: '今晚聊聊怎么调整' },
      });
    }

    // 5) 生活规律：压力大 → 计划完成率下降
    const tasksByDay = new Map<string, { due: number; done: number }>();
    for (const g of s.goals) for (const t of g.tasks) {
      if (t.due > at || diffDays(at, t.due) >= 28) continue;
      const r = tasksByDay.get(t.due) || { due: 0, done: 0 };
      r.due++;
      if (t.status === 'done') r.done++;
      tasksByDay.set(t.due, r);
    }
    const rateOf = (list: JournalEntry[]) => {
      let due = 0, done = 0;
      for (const j of list) {
        const r = tasksByDay.get(j.date);
        if (r) { due += r.due; done += r.done; }
      }
      return due >= 3 ? done / due : null;
    };
    const rs = rateOf(stressed);
    const rc = rateOf(calm);
    if (rs !== null && rc !== null && rc - rs >= 0.3) {
      found.push({
        key: 'pattern:stress-progress',
        kind: 'pattern',
        severity: 'info',
        title: '工作压力正在影响你的目标进度',
        body: `压力大的日子，当天任务完成率是 ${Math.round(rs * 100)}%；其他日子是 ${Math.round(rc * 100)}%。也许可以把高强度任务安排在压力较小的日子，高压日只保留 20 分钟的轻量任务。`,
        evidence: [`近 4 周高压日 ${stressed.length} 天`, `其他日子 ${calm.length} 天`],
      });
    }

  }

  // 7) 习惯连续失败
  for (const h of s.habits) {
    const recent = [...h.logs].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 7);
    const fails = recent.filter((l) => !l.done).length;
    if (recent.length >= 5 && fails >= 4) {
      found.push({
        key: `habit:${h.id}`,
        kind: 'habit',
        severity: 'warn',
        title: `「${h.title}」最近 ${recent.length} 次里有 ${fails} 次没做到`,
        body: '重复提醒解决不了问题。我们结合你的作息记录，一起把它重新设计成更容易做到的版本。',
        evidence: recent.slice(0, 5).map((l) => `${label(l.date)}：${l.done ? '完成' : '未完成'}${l.value ? `（${l.value}）` : ''}`),
        action: { type: 'habit_redesign', targetId: h.id, label: '重新设计这个习惯' },
      });
    }
  }

  const scheduled=scheduledFindings(s,clock);
  // 严重风险优先，晚间优先周评和复盘，白天优先具体目标的调整建议。
  // 同一目标的周评和进度风险合并，保留原来的试排依据。
  for (const item of scheduled.filter(i=>i.key.startsWith('weekly:'))) {
    const risk=found.find(i=>i.action?.type==='replan' && i.action.targetId===item.action?.targetId);
    if (risk) {
      item.evidence.push(...risk.evidence);
      item.severity=risk.severity;
      found.splice(found.indexOf(risk),1);
    }
  }
  const candidates=clock.getHours()>=21 ? [...scheduled,...found] : [...found,...scheduled];
  const priority={alert:0,warn:1,info:2};
  candidates.sort((a,b)=>priority[a.severity]-priority[b.severity]);
  return merge(candidates, clock);
}

/** 用户处理或忽略过的提醒，7 天内不再重复出现 */
const COOLDOWN_DAYS = 7;
/** 已收起的提醒保留 30 天，之后清理 */
const KEEP_DAYS = 30;

/**
 * 每类问题（同一个 key）同一时间只保留一条：
 * - 仍待处理：原地更新内容，不重复推送
 * - 用户刚处理或忽略过：冷却期内不再出现
 * - 条件已不成立：自动收起（expired）
 */
function merge(found: Omit<Insight, 'id' | 'createdAt' | 'status'>[], clock:Date): Insight[] {
  const s = db();
  const stamp = now(clock), at=fmt(clock);
  const group=(i:Pick<Insight,'key'|'action'>)=>i.action?.type==='replan' && i.action.targetId
    ? 'replan:'+i.action.targetId : i.key;
  const existing=new Map(s.insights.filter(i=>i.status==='new').map(i=>[group(i),i]));
  const blocked=new Set(s.insights.filter(i=>['dismissed','done'].includes(i.status)
    && clock.getTime()-Date.parse(i.updatedAt || i.createdAt)<COOLDOWN_DAYS*86400000).map(group));
  const hasRisk=found.some(c=>c.action?.type==='replan');
  const handled=new Set<string>();
  const kept=new Set<string>();
  const fresh: Insight[] = [];
  const used=s.insights.filter(i=>i.createdAt.slice(0,10)===at).length;
  for (const f of found) {
    const key=group(f);
    if (handled.has(key) || blocked.has(key)) continue;
    if (f.key==='schedule:load' && hasRisk) continue;
    handled.add(key);
    const old=existing.get(key);
    if (old?.status === 'new') {
      kept.add(old.id);
      Object.assign(old, f, { action:f.action, updatedAt: stamp });
      continue;
    }
    if (used+fresh.length>=dailyLimit(clock)) continue;
    const item: Insight = { ...f, id: uid('i_'), createdAt: stamp, updatedAt: stamp, status: 'new' };
    fresh.push(item);
  }
  for (const i of s.insights) {
    if (i.status === 'new' && !kept.has(i.id)) Object.assign(i, { status: 'expired', updatedAt: stamp });
  }
  s.insights = [...fresh, ...s.insights].filter((i) => i.status === 'new' || diffDays(at, (i.updatedAt || i.createdAt).slice(0, 10)) < KEEP_DAYS);
  s.meta.lastScan = stamp;
  return fresh;
}

export function setInsightStatus(id: string, status: Insight['status']) {
  const i = db().insights.find((x) => x.id === id);
  if (!i) throw new Error('提醒不存在');
  Object.assign(i, { status, updatedAt: now() });
  return i;
}

function resolveInsights(match: (i: Insight) => boolean) {
  const stamp = now();
  for (const i of db().insights) if (i.status === 'new' && match(i)) Object.assign(i, { status: 'done', updatedAt: stamp });
}

// ---------------- 诊断与动态调整 ----------------

const CHANGE_WORDS = ['不想', '没兴趣', '换个方向', '换方向', '动摇', '犹豫', '不确定要不要', '意义不大', '想放弃'];

export async function diagnose(goalId: string): Promise<Adjustment> {
  const s = db();
  const g = s.goals.find((x) => x.id === goalId);
  if (!g) throw new Error('目标不存在');
  const at = today();
  const from = addDays(at, -21);
  const missed = g.tasks.filter((t) => !t.rescheduled && t.due >= from && t.due<at && isMissed(t, at));
  const done = g.tasks.filter((t) => t.due >= from && t.due < at && t.status === 'done');
  const js = s.profile.permissions.useJournal ? recentJournals(21, at) : [];

  const stressedDays = js.filter((j) => j.stress >= 4);
  const realizedWeekly = done.reduce((n, t) => n + t.estimateHours, 0) / 3;
  const avg = (ts: Task[]) => (ts.length ? ts.reduce((n, t) => n + t.estimateHours, 0) / ts.length : 0);
  const bigMissed = missed.filter((t) => t.estimateHours >= 2.5);
  const text = js.flatMap((j) => j.messages.filter((m) => m.role === 'user').map((m) => m.content)).join('\n');
  const changeHits = countHits(text, CHANGE_WORDS);

  const evidence: string[] = [`近三周到期 ${missed.length + done.length} 项任务，完成 ${done.length} 项，未完成 ${missed.length} 项`];
  if (js.length) evidence.push(`同期 ${js.length} 条生活记录中，${stressedDays.length} 天压力较大`);
  evidence.push(`计划每周投入 ${g.weeklyHours} 小时，按已完成任务估算每周约 ${realizedWeekly.toFixed(1)} 小时`);
  if (bigMissed.length) evidence.push(`未完成任务中有 ${bigMissed.length} 项单次需要 2.5 小时以上`);
  const sampled = stressedDays.slice(0, 2).map((j) => `${label(j.date)}：“${j.events[0] || j.summary}”`);
  evidence.push(...sampled);

  // 复盘里记下的“没做的原因”是最直接的证据，优先按它判断
  const reasons = new Map<string, number>();
  for (const t of missed) if (t.reason) reasons.set(t.reason, (reasons.get(t.reason) || 0) + 1);
  const tagged = [...reasons.values()].reduce((a, b) => a + b, 0);
  const [topReason, topCount] = [...reasons.entries()].sort((a, b) => b[1] - a[1])[0] || [];
  if (tagged) evidence.unshift(`复盘里记下的原因：${[...reasons.entries()].map(([k, n]) => `${REASON_TEXT[k]} ${n} 次`).join('，')}`);

  let cause: DiagnosisCause;
  if (tagged >= 2 && topCount! / tagged >= 0.5 && topReason !== 'other' && topReason !== 'unexpected') cause = topReason === 'unwilling' ? 'goal_changed' : (topReason as DiagnosisCause);
  else if (changeHits >= 2) cause = 'goal_changed';
  else if ((js.length && stressedDays.length / js.length >= 0.4) || realizedWeekly < g.weeklyHours * 0.5) cause = 'no_time';
  else if (bigMissed.length >= missed.length / 2 && avg(missed) > avg(done) * 1.2) cause = 'too_hard';
  else cause = 'other';

  const result=feedback(g,at);
  evidence.push(...result.evidence);
  const llm = await chatJSON<{ cause: DiagnosisCause; explanation: string }>(
    `你是用户的成长教练，用户的目标计划连续落后。请根据证据判断主要原因（too_hard 任务太难 / no_time 时间不足 / goal_changed 目标发生变化 / other），
用 2-3 句话向用户解释原因（基于证据、不评判，不要提出具体的调整方案，方案由系统另行给出）。
输出：{"cause":"","explanation":""}`,
    `${userContext(g.title)}\n\n目标：${g.title}（截止 ${g.deadline}，${g.deadlineType === 'fixed' ? '固定日期不能改，方案只能缩小范围' : '可以顺延'}）\n证据：\n${evidence.map((e) => '- ' + e).join('\n')}\n未完成任务：${missed.map((t) => `${t.title}(${t.estimateHours}h)`).join('；')}\n规则引擎的初步判断：${cause}`,
  );
  if (llm && ['too_hard', 'no_time', 'goal_changed', 'other'].includes(llm.cause)) cause = llm.cause;

  const adaptive = cause!=='goal_changed' && result.strategy!=='keep' && !tagged;
  if (adaptive) cause=result.strategy==='split' ? 'too_hard' : 'no_time';
  const proposal = buildProposal(g, cause, missed, realizedWeekly, at,adaptive ? result.capacity : undefined);
  const preview = structuredClone(g);
  applyProposal(preview,proposal,at);
  proposal.changes = describe(g,preview).split('\n').slice(1);
  if (!proposal.changes.length) proposal.changes = ['本次没有任务需要调整'];
  // 方案的摘要和条目必须与“采纳后实际执行的改动”一致，所以始终用规则生成的版本；大模型只负责解释原因


  const adj: Adjustment = {
    id: uid('a_'),
    createdAt: now(),
    trigger: missed.length ? `近三周有 ${missed.length} 项任务未完成` : '用户主动发起调整',
    diagnosis: { cause, explanation: adaptive ? result.advice : llm?.explanation || explain(cause, stressedDays.length, js.length, realizedWeekly, g.weeklyHours), evidence },
    proposal,
    status: 'pending',
    baseRevision: revision({...g,adjustments:g.adjustments.filter(a=>a.status!=='pending')}),
  };
  g.adjustments = g.adjustments.filter((a) => a.status !== 'pending');
  g.adjustments.unshift(adj);
  return adj;
}

function explain(cause: DiagnosisCause, stressed: number, total: number, realized: number, planned: number): string {
  switch (cause) {
    case 'no_time':
      return `问题更可能出在时间上，而不是你的能力或意愿：近三周里有 ${stressed}/${total} 天工作压力较大，实际每周只挤出了约 ${realized.toFixed(1)} 小时，而计划是 ${planned} 小时。`;
    case 'too_hard':
      return '未完成的大多是单次耗时较长的任务。任务颗粒度太大时，很难在零碎时间里启动，拆小一点会更容易开始。';
    case 'goal_changed':
      return '你最近几次聊天里流露出对这个目标的犹豫。在继续调整计划之前，值得先确认它对你是否仍然重要。';
    default:
      return '没有发现单一的主要原因。可以先把未完成的任务重新排期，同时多记录几天，帮我更准确地判断。';
  }
}

function buildProposal(g: Goal, cause: DiagnosisCause, missed: Task[], realized: number, at: string, capacity?:number): Adjustment['proposal'] {
  if (capacity!==undefined && cause==='no_time') return fitWeek(g,missed,capacity,at);
  const nextMonday = addDays(weekStart(at), 7);
  if (cause === 'goal_changed') {
    return {
      summary: '先暂停推进，花一次对话重新确认这个目标',
      changes: ['本周不安排新任务', '进行一次目标重审：它对你还重要吗？', '如需更换方向，我会基于新目标重新规划'],
      removeTaskIds: [],
      addTasks: [{ milestoneId: g.milestones[0]?.id || '', title: '花 30 分钟重新审视目标：写下继续或调整的理由', due: addDays(at, 2), estimateHours: 0.5 }],
    };
  }
  if (cause === 'too_hard') {
    const addTasks = missed.flatMap((t, i) =>
      t.estimateHours >= 2
        ? [
            { milestoneId: t.milestoneId, title: `${t.title}（第一步）`, due: addDays(nextMonday, i), estimateHours: Math.ceil(t.estimateHours) / 2 },
            { milestoneId: t.milestoneId, title: `${t.title}（第二步）`, due: addDays(nextMonday, i + 3), estimateHours: Math.ceil(t.estimateHours) / 2 },
          ]
        : [{ milestoneId: t.milestoneId, title: t.title, due: addDays(nextMonday, i), estimateHours: t.estimateHours }],
    );
    return {
      summary: '把大任务拆成 1 小时左右的小步骤，降低启动难度',
      changes: [`拆分 ${missed.filter((t) => t.estimateHours >= 2).length} 项大任务`, '每个小步骤都可以在一个晚上完成', '截止日期保持不变'],
      removeTaskIds: missed.map((t) => t.id),
      addTasks,
    };
  }
  const weeklyHours = capacity ?? Math.max(2, Math.round(Math.max(realized * 1.3, g.weeklyHours * 0.6)));
  if (g.deadlineType === 'fixed') return narrowScope(g, missed, weeklyHours, at);
  const backlogHours = missed.reduce((n, t) => n + t.estimateHours, 0);
  const shiftDays = clamp(Math.ceil(backlogHours / weeklyHours) * 7, 7, 35);
  const deadline = addDays(g.deadline, shiftDays);
  const addTasks = missed.map((t, i) => ({
    milestoneId: t.milestoneId,
    title: t.title,
    due: addDays(nextMonday, Math.floor((i * 7) / Math.max(1, Math.round(weeklyHours / 2))) + (i % 2) * 2),
    estimateHours: Math.min(t.estimateHours, 1.5),
  }));
  return {
    summary: `每周投入从 ${g.weeklyHours} 小时调整为 ${weeklyHours} 小时，截止日顺延 ${shiftDays} 天`,
    changes: [
      `把每周投入下调到 ${weeklyHours} 小时，和你最近的真实节奏对齐`,
      `${missed.length} 项未完成任务重新排期，单次不超过 1.5 小时`,
      `后续任务整体顺延 ${shiftDays} 天，截止日调整为 ${label(deadline)}`,
      '高压日只安排 20 分钟的轻量任务，保持节奏不断档',
    ],
    weeklyHours,
    deadline,
    shiftDays,
    removeTaskIds: missed.map((t) => t.id),
    addTasks,
  };
}

// 按周预排。保留能原样执行的任务，只把超出预算的部分拆开或往后排。
function fitWeek(g:Goal, missed:Task[], budget:number, at:string):Adjustment['proposal'] {
  const weeklyHours=clamp(budget,1,40);
  const future=g.tasks.filter(t=>!t.rescheduled && t.status==='todo' && t.due>=at);
  const fixed=g.deadlineType==='fixed';
  const removeTaskIds:string[]=[], dropTaskIds:string[]=[];
  const addTasks:Adjustment['proposal']['addTasks']=[];
  let week=weekStart(at), left=weeklyHours, deadline=g.deadline;
  for (const t of (fixed ? [...future,...missed] : [...missed,...future])) {
    const earliest=t.due<at ? at : t.due;
    if (weekStart(earliest)>week) {week=weekStart(earliest);left=weeklyHours;}
    if (t.due>=at && weekStart(t.due)===week && t.estimateHours<=left) {
      left-=t.estimateHours;
      continue;
    }
    if (fixed && (t.due<at || week>deadline)) {
      dropTaskIds.push(t.id);
      continue;
    }
    let hours=clamp(t.estimateHours,0.25,40);
    const parts:Adjustment['proposal']['addTasks']=[];
    const originalWeek:string=week, originalLeft:number=left;
    while (hours>0) {
      if (left<0.25) { week=addDays(week,7); left=weeklyHours; }
      if (fixed && week>deadline) break;
      const due=week>earliest ? week : earliest;
      const estimateHours=Math.min(hours,left);
      parts.push({title:t.title,estimateHours,due,milestoneId:t.milestoneId});
      hours-=estimateHours;
      left-=estimateHours;
    }
    if (hours>0) {
      week=originalWeek; left=originalLeft;
      dropTaskIds.push(t.id);
      continue;
    }
    removeTaskIds.push(t.id);
    parts.forEach((p,i)=>{
      if (p.due>deadline) deadline=p.due;
      if (parts.length>1) p.title+='（'+(i+1)+'/'+parts.length+'）';
      addTasks.push(p);
    });
  }
  return {weeklyHours,deadline,removeTaskIds,dropTaskIds,addTasks,changes:[],
    summary:'每周安排最多 '+weeklyHours+' 小时，'+(fixed?'截止日不变，移出 '+dropTaskIds.length+' 项':'截止日为 '+deadline)};
}

/** 截止日不能动：错过的不再补，后续每周只保留做得完的量，优先保留每类任务至少一次 */
function narrowScope(g: Goal, missed: Task[], weeklyHours: number, at: string): Adjustment['proposal'] {
  const future = g.tasks.filter((t) => !t.rescheduled && t.status === 'todo' && t.due >= at);
  const byWeek = new Map<string, Task[]>();
  for (const t of future) {
    const wk = weekStart(t.due);
    byWeek.set(wk, [...(byWeek.get(wk) || []), t]);
  }
  const drop: Task[] = [];
  for (const list of byWeek.values()) {
    // 每类任务先保留一次，重复的练习优先删减
    const seen = new Set<string>();
    const firsts = list.filter((t) => !seen.has(t.title) && seen.add(t.title));
    const repeats = list.filter((t) => !firsts.includes(t));
    let load = 0;
    for (const t of [...firsts, ...repeats]) {
      if (load === 0 || load + t.estimateHours <= weeklyHours) load += t.estimateHours;
      else drop.push(t);
    }
  }
  const daysLeft = diffDays(g.deadline, at);
  const keptHours = future.filter((t) => !drop.includes(t)).reduce((n, t) => n + t.estimateHours, 0);
  return {
    summary: `截止日不变，每周投入调整为 ${weeklyHours} 小时，只保留做得完的核心任务`,
    changes: [
      `截止日 ${label(g.deadline)} 不变，还有 ${daysLeft} 天`,
      `每周投入从 ${g.weeklyHours} 小时调整为 ${weeklyHours} 小时，和你最近的真实节奏对齐`,
      missed.length ? `之前错过的 ${missed.length} 项不再补做，避免越欠越多` : '没有需要补做的任务',
      drop.length ? `后续删减 ${drop.length} 项重复练习，剩余约 ${Math.round(keptHours)} 小时的核心任务` : '后续任务量已经在可承受范围内',
      '如果下一个阶段结束时仍然落后，再一起评估是否调整目标本身（例如目标分数）',
    ],
    weeklyHours,
    removeTaskIds: missed.map((t) => t.id),
    dropTaskIds: drop.map((t) => t.id),
    addTasks: [],
  };
}

function applyProposal(g: Goal, p: Adjustment['proposal'], at: string) {
  const dropIds = new Set(p.dropTaskIds || []);
  for (const t of g.tasks) {
    if (!p.removeTaskIds.includes(t.id) && !dropIds.has(t.id)) continue;
    t.status = 'skipped';
    t.rescheduled = true;
    if (dropIds.has(t.id) || g.deadlineType === 'fixed') t.dropped = true;
  }
  if (p.shiftDays) for (const t of g.tasks) if (!t.rescheduled && t.status === 'todo' && t.due >= at) t.due = addDays(t.due, p.shiftDays);
  for (const t of p.addTasks) g.tasks.push({ ...t, id: uid('t_'), goalId: g.id, status: 'todo' });
  g.tasks.sort((x, y) => x.due.localeCompare(y.due));
  if (p.weeklyHours) g.weeklyHours = p.weeklyHours;
  if (p.deadline && g.deadlineType !== 'fixed') {
    g.deadline = p.deadline;
    const last = g.milestones[g.milestones.length - 1];
    if (last) last.end = p.deadline;
  }
  alignPlan(g);
}

export function resolveAdjustment(goalId: string, adjId: string, accept: boolean) {
  const g = db().goals.find((x) => x.id === goalId);
  const a = g?.adjustments.find((x) => x.id === adjId);
  if (!g || !a || a.status !== 'pending') throw new Error('调整方案不存在或已处理');
  const before = structuredClone(g);
  before.adjustments = before.adjustments.filter(x=>x.id!==adjId);
  if (accept && (!a.baseRevision || revision(before)!==a.baseRevision))
    throw Object.assign(new Error('计划已变化，请取消旧方案并重新分析'),{status:409});
  a.status = accept ? 'accepted' : 'rejected';
  if (!accept) return g;
  applyProposal(g,a.proposal,a.createdAt.slice(0,10));
  // 相关提醒视为已处理
  resolveInsights((i) => i.action?.targetId === g.id && i.action.type === 'replan');
  remember({before:[before],after:[g]});
  return g;
}

// ---------------- 阶段总结 ----------------

export async function makeReport(goalId: string): Promise<Report> {
  const s = db();
  const g = s.goals.find((x) => x.id === goalId);
  if (!g) throw new Error('目标不存在');
  const at = today();
  const prev = s.reports.filter((r) => r.goalId === goalId).sort((a, b) => b.to.localeCompare(a.to))[0];
  const from = prev ? addDays(prev.to, 1) : g.createdAt.slice(0, 10);
  const inRange = g.tasks.filter((t) => t.due >= from && t.due <= at);
  const doneT = inRange.filter((t) => t.status === 'done');
  const p = goalProgress(g, at);
  const js = s.profile.permissions.useJournal ? s.journals.filter((j) => j.date >= from && j.date <= at) : [];

  const sourceCount = new Map<string, number>();
  for (const j of js) for (const src of j.stressSources) sourceCount.set(src, (sourceCount.get(src) || 0) + 1);
  const obstacles = [...sourceCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, n]) => `${k}压力（${n} 天提到）`);
  const skipped = inRange.filter((t) => isMissed(t, at));
  if (skipped.length) obstacles.push(`${skipped.length} 项任务未按时完成，例如「${skipped[0].title}」`);
  const late = js.filter((j) => j.sleep?.late).length;
  if (late >= 3) obstacles.push(`有 ${late} 天晚睡，影响了第二天的精力`);

  const gapPct = Math.round((p.expected - p.rate) * 100);
  const adjustedCount = g.adjustments.filter((a) => a.status === 'accepted' && a.createdAt.slice(0, 10) >= from).length;
  const base = adjustedCount ? '（按调整后的计划）' : '';
  const report: Report = {
    id: uid('r_'),
    goalId,
    createdAt: now(),
    from,
    to: at,
    completionRate: inRange.length ? doneT.length / inRange.length : 0,
    overallRate: p.rate,
    expectedRate: p.expected,
    adjustedCount,
    doneCount: doneT.length,
    totalCount: inRange.length,
    achievements: doneT.slice(-5).map((t) => t.title),
    obstacles: obstacles.length ? obstacles : ['这段时间没有发现明显阻碍'],
    gap:
      (gapPct > 5 ? `整体进度 ${Math.round(p.rate * 100)}%，比计划${base}落后 ${gapPct} 个百分点。` : gapPct < -5 ? `整体进度 ${Math.round(p.rate * 100)}%，比计划${base}超前 ${-gapPct} 个百分点。` : `整体进度 ${Math.round(p.rate * 100)}%，与计划${base}基本一致。`) +
      (adjustedCount ? `这段时间调整过 ${adjustedCount} 次计划，按原计划的完成率是 ${Math.round((inRange.length ? doneT.length / inRange.length : 0) * 100)}%。` : ''),
    suggestions: [],
  };
  report.suggestions = gapPct > 10
    ? ['先发起一次计划调整，把节奏和真实可用时间对齐', '每周只锁定 1 个最重要的任务，其余作为加分项', obstacles[0]?.includes('工作') ? '高压周提前减少任务量，而不是事后补' : '固定每周两个晚上作为“目标时间”']
    : ['保持现有节奏，下一阶段可以适度提高难度', '把已完成的成果整理成可展示的材料', '每周日晚花 10 分钟回顾本周进展'];

  const llm = await chatJSON<{ achievements: string[]; obstacles: string[]; gap: string; suggestions: string[] }>(
    '你在为用户撰写目标的阶段总结。基于给定数据，用温和、具体的语言改写 achievements（2-5 条成果）、obstacles（主要障碍）、gap（与预期差距，一句话）、suggestions（3 条下一阶段建议）。不要编造数据。输出 {"achievements":[],"obstacles":[],"gap":"","suggestions":[]}',
    `${userContext()}\n目标：${g.title}\n数据：${JSON.stringify(report)}\n期间复盘摘要：${js.map((j) => j.summary).join(' / ')}`,
  );
  if (llm) Object.assign(report, { achievements: llm.achievements || report.achievements, obstacles: llm.obstacles || report.obstacles, gap: llm.gap || report.gap, suggestions: llm.suggestions || report.suggestions });
  // 引用这段时间复盘里的原话作为证据（最多 3 条：最好的一天、最难的一天、最近一天）
  const quotes = [...js].sort((a, b) => b.mood - a.mood);
  const pick = [quotes[0], quotes[quotes.length - 1], js[0]].filter((j, i, a) => j && a.indexOf(j) === i).slice(0, 3);
  report.quotes = pick.map((j) => ({ date: j.date, text: (j.messages.find((m) => m.role === 'user')?.content || j.summary).slice(0, 60) }));
  s.reports.unshift(report);
  return report;
}

// ---------------- 习惯重新设计 ----------------

export async function redesignHabit(habitId: string) {
  const s = db();
  const h = s.habits.find((x) => x.id === habitId);
  if (!h) throw new Error('习惯不存在');
  const logs = [...h.logs].sort((a, b) => a.date.localeCompare(b.date)).slice(-14);
  const rate = logs.length ? logs.filter((l) => l.done).length / logs.length : 0;
  const analysis = [`最近 ${logs.length} 次记录完成 ${logs.filter((l) => l.done).length} 次（${Math.round(rate * 100)}%）`];
  let plan: string[];
  const next: { newTitle?: string; newTarget?: string; newCue?: string } = {};

  const sleepRelated = /起床|早起|睡|作息/.test(h.title + h.target);
  if (sleepRelated) {
    const beds = s.journals.filter((j) => s.profile.permissions.useJournal && j.sleep?.bedtime && diffDays(today(), j.date) < 21).map((j) => bedMinutes(j.sleep!.bedtime!));
    const target = h.target.match(/(\d{1,2})[:：点](\d{2})?/);
    const targetMin = target ? Number(target[1]) * 60 + Number(target[2] || 0) : 7 * 60;
    const wakes = logs.map((l) => l.value?.match(/(\d{1,2}):(\d{2})/)).filter(Boolean).map((m) => Number(m![1]) * 60 + Number(m![2]));
    const fmtMin = (raw: number) => { const m = Math.round(raw / 5) * 5; return `${String(Math.floor(((m % 1440) + 1440) % 1440 / 60)).padStart(2, '0')}:${String(((m % 60) + 60) % 60).padStart(2, '0')}`; };
    if (beds.length) {
      const avgBed = beds.reduce((a, b) => a + b, 0) / beds.length;
      analysis.push(`最近记录的平均入睡时间约 ${fmtMin(avgBed)}，按 7.5 小时睡眠，自然醒来大约在 ${fmtMin(avgBed + 450)}`);
    }
    if (wakes.length) {
      const avgWake = wakes.reduce((a, b) => a + b, 0) / wakes.length;
      analysis.push(`实际起床时间平均 ${fmtMin(avgWake)}，比目标晚 ${Math.round(avgWake - targetMin)} 分钟`);
      const step = Math.max(15, Math.round((avgWake - targetMin) / 3 / 5) * 5);
      const first = fmtMin(avgWake - step);
      next.newTarget = `${first} 前起床`;
      next.newTitle = /\d{1,2}[:：]\d{2}/.test(h.title) ? h.title.replace(/\d{1,2}[:：]\d{2}/, first) : `早上 ${first} 起床`;
      next.newCue = `${fmtMin(targetMin - 480)} 前放下手机上床`;
      plan = [
        `先把目标调整为 ${fmtMin(avgWake - step)}，每周提前 ${step} 分钟，约 ${Math.ceil((avgWake - targetMin) / step)} 周后达到 ${fmtMin(targetMin)}`,
        `把入睡时间锚定在 ${fmtMin(targetMin - 480)}，比起床时间更值得先管住`,
        '睡前 30 分钟手机放到卧室外，用闹钟代替手机',
        '工作压力大的晚上，先写 3 行“明天要处理的事”，把担心留在纸上',
      ];
    } else {
      plan = ['先连续 3 天记录实际起床时间，找到真实起点', `把入睡时间锚定在 ${fmtMin(targetMin - 480)}`, '睡前 30 分钟手机放到卧室外'];
    }
    analysis.push('问题不在意志力：入睡时间没有提前，起床时间就很难提前');
  } else {
    const byWeekday = new Map<number, { n: number; d: number }>();
    for (const l of logs) {
      const wd = new Date(l.date).getDay();
      const r = byWeekday.get(wd) || { n: 0, d: 0 };
      r.n++;
      if (l.done) r.d++;
      byWeekday.set(wd, r);
    }
    analysis.push('失败多发生在工作日晚上，这时意志力和精力都最低');
    next.newTarget = '2 分钟版本：开始做就算完成';
    next.newCue = h.cue || '晚饭后';
    plan = [
      `缩小到“2 分钟版本”：只要开始做「${h.title}」就算完成`,
      `绑定一个已有的固定行为：${h.cue || '晚饭后'}立刻开始`,
      '提前准备好环境（把书/运动服放在显眼处），减少启动成本',
      '连续完成 7 天后，再逐步恢复到原来的标准',
    ];
  }

  const llm = await chatJSON<{ analysis: string[]; plan: string[]; newTitle?: string; newTarget?: string; newCue?: string }>(
    '你是行为设计教练。用户的一个习惯连续失败。基于给出的分析数据，补充更贴合用户的分析（2-4 条）和可执行的新方案（3-5 条），方案需具体、渐进；并给出采用方案后这个习惯的新名称 newTitle、新标准 newTarget 和新触发场景 newCue（各 20 字以内，三者必须互相一致，时间点也要一致）。输出 {"analysis":[],"plan":[],"newTitle":"","newTarget":"","newCue":""}',
    `${userContext()}\n习惯：${h.title}，目标：${h.target}，触发：${h.cue}\n记录：${logs.map((l) => `${l.date} ${l.done ? '完成' : '未完成'} ${l.value || ''}`).join('；')}\n初步分析：${analysis.join('；')}\n初步方案：${plan.join('；')}`,
  );
  const r: HabitRedesign = {
    at: now(),
    analysis: llm?.analysis?.length ? llm.analysis.slice(0, 5) : analysis,
    plan: llm?.plan?.length ? llm.plan.slice(0, 6) : plan,
    // 大模型改了方案时，名称、标准、触发三项整体采用它的版本，避免和规则版本混在一起互相矛盾
    ...(llm?.newTarget
      ? { newTitle: llm.newTitle ? String(llm.newTitle).slice(0, 40) : undefined, newTarget: String(llm.newTarget).slice(0, 40), newCue: llm.newCue ? String(llm.newCue).slice(0, 40) : next.newCue }
      : next),
  };
  h.redesigns.unshift(r);
  return h as Habit;
}

/** 用户确认采用新方案：写回习惯本身，之后的打卡按新标准记录 */
export function applyRedesign(habitId: string) {
  const h = db().habits.find((x) => x.id === habitId);
  const r = h?.redesigns[0];
  if (!h || !r) throw new Error('没有可采用的方案');
  if (r.newTitle) h.title = r.newTitle;
  if (r.newTarget) h.target = r.newTarget;
  if (r.newCue) h.cue = r.newCue;
  r.appliedAt = now();
  resolveInsights((i) => i.action?.targetId === h.id);
  return h;
}
