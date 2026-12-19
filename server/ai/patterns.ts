// 记录 → 成长：从复盘记录里找“生活因素 × 目标进展”的规律，每条规律附一个可执行的调整建议，
// 用户确认后才写回成长（习惯标准、任务日期、目标）。所有结论都基于真实记录，并附依据。

import type { Goal, JournalEntry, Pattern, Task } from '../../src/lib/types.ts';
import { addDays, diffDays, label, today } from '../../src/lib/date.ts';
import { db, now, uid } from '../db.ts';
import { bedMinutes } from '../text.ts';

const WINDOW = 28;
const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const dow = (d: string) => new Date(d + 'T12:00:00').getDay();

type DayStat = { date: string; due: number; done: number; journal?: JournalEntry };

function dayStats(at: string, goalId?: string): Map<string, DayStat> {
  const s = db();
  const map = new Map<string, DayStat>();
  for (let i = 0; i < WINDOW; i++) {
    const d = addDays(at, -i - 1);
    map.set(d, { date: d, due: 0, done: 0, journal: s.journals.find((j) => j.date === d) });
  }
  for (const g of s.goals) {
    if (goalId && g.id !== goalId) continue;
    for (const t of g.tasks) {
      if (t.dropped) continue;
      const r = map.get(t.due);
      if (!r) continue;
      r.due++;
      if (t.status === 'done') r.done++;
    }
  }
  return map;
}

const rate = (xs: DayStat[]) => {
  const due = xs.reduce((n, x) => n + x.due, 0);
  return due >= 3 ? xs.reduce((n, x) => n + x.done, 0) / due : null;
};
const pct = (n: number) => `${Math.round(n * 100)}%`;

export function findPatterns(at = today()): Pattern[] {
  const s = db();
  if (!s.profile.permissions.useJournal) return [];
  const out: Pattern[] = [];
  const stats = [...dayStats(at).values()];
  const withJ = stats.filter((x) => x.journal);
  const mainGoal = s.goals.find((g) => g.status === 'active' && g.horizon !== 'long' && g.tasks.length) || s.goals.find((g) => g.status === 'active');

  // 1) 高压日的完成率明显更低 → 高压日只留轻量任务
  const hi = withJ.filter((x) => x.journal!.stress >= 4);
  const lo = withJ.filter((x) => x.journal!.stress < 4);
  const rh = rate(hi), rl = rate(lo);
  if (rh !== null && rl !== null && rl - rh >= 0.25 && hi.length >= 3) {
    out.push({
      id: 'stress-progress',
      title: '压力大的日子，计划基本做不完',
      body: `近四周压力大的 ${hi.length} 天里，当天任务完成率是 ${pct(rh)}；其他日子是 ${pct(rl)}。`,
      evidence: hi.slice(0, 4).map((x) => `${label(x.date)}：压力 ${x.journal!.stress}/5，完成 ${x.done}/${x.due}`),
      suggestion: mainGoal && {
        label: '高压日只留轻量任务',
        detail: `把「${mainGoal.title}」接下来每周最长的那项任务挪到周末，工作日只留 1 小时以内的任务。`,
        kind: 'lighten_stress_days',
        goalId: mainGoal.id,
      },
    });
  }

  // 1b) 压力大的日子更容易晚睡 → 高压日放宽早起标准
  const hiLate = hi.filter((x) => x.journal!.sleep?.late).length;
  const loLate = lo.filter((x) => x.journal!.sleep?.late).length;
  const wake = s.habits.find((h) => /起床|早起/.test(h.title + h.target));
  if (hi.length >= 4 && hiLate / hi.length >= 0.6 && (lo.length === 0 || loLate / lo.length < 0.4)) {
    const relaxed = wake ? relaxTime(wake.target || wake.title, 30) : null;
    out.push({
      id: 'stress-late',
      title: '压力大的日子，你更容易晚睡',
      body: `近四周压力大的 ${hi.length} 天里有 ${hiLate} 天晚睡；其他 ${lo.length} 天里只有 ${loLate} 天。`,
      evidence: hi.filter((x) => x.journal!.sleep?.late).slice(0, 4).map((x) => `${label(x.date)}：压力 ${x.journal!.stress}/5，${x.journal!.sleep?.bedtime || '晚'}入睡`),
      suggestion: wake && relaxed
        ? { label: '高压日放宽早起标准', detail: `给「${wake.title}」加一条规则：压力大的第二天，标准放宽到 ${relaxed}，算做到。`, kind: 'habit_relax', habitId: wake.id, value: relaxed }
        : undefined,
    });
  }

  // 1c) 高压日的习惯完成率
  for (const h of s.habits) {
    const logs = h.logs.filter((l) => diffDays(at, l.date) <= WINDOW && l.date < at);
    const onHi = logs.filter((l) => (s.journals.find((j) => j.date === l.date)?.stress ?? 0) >= 4);
    const onLo = logs.filter((l) => {
      const j = s.journals.find((x) => x.date === l.date);
      return j && j.stress < 4;
    });
    if (onHi.length < 3 || onLo.length < 3) continue;
    const rH = onHi.filter((l) => l.done).length / onHi.length;
    const rL = onLo.filter((l) => l.done).length / onLo.length;
    if (rL - rH >= 0.3 && !out.some((p) => p.suggestion?.habitId === h.id)) {
      out.push({
        id: `stress-habit-${h.id}`,
        title: `高压日里，「${h.title}」很难坚持`,
        body: `压力大的日子完成率是 ${pct(rH)}，其他日子是 ${pct(rL)}。`,
        evidence: onHi.slice(0, 4).map((l) => `${label(l.date)}：${l.done ? '做到了' : '没做到'}${l.value ? `（${l.value}）` : ''}`),
        suggestion: { label: '高压日改成最小版本', detail: `给「${h.title}」加一条规则：压力大的日子，做最小版本（例如 5 分钟）就算做到。`, kind: 'habit_relax', habitId: h.id, value: '最小版本' },
      });
    }
  }

  // 2) 某几个工作日几乎从不完成 → 把这几天的任务挪走
  const byDow = new Map<number, DayStat[]>();
  for (const x of stats) byDow.set(dow(x.date), [...(byDow.get(dow(x.date)) || []), x]);
  const overall = rate(stats);
  const weak = [...byDow.entries()]
    .map(([d, xs]) => ({ d, r: rate(xs), due: xs.reduce((n, x) => n + x.due, 0) }))
    .filter((x) => x.r !== null && x.due >= 3 && x.r! <= 0.25 && overall !== null && overall - x.r! >= 0.25)
    .sort((a, b) => a.r! - b.r!);
  if (weak.length && mainGoal) {
    const days = weak.slice(0, 2).map((x) => x.d);
    out.push({
      id: 'weak-weekdays',
      title: `${days.map((d) => WD[d]).join('、')}几乎从不完成任务`,
      body: `近四周${days.map((d) => WD[d]).join('、')}的任务完成率是 ${weak.slice(0, 2).map((x) => pct(x.r!)).join('、')}，整体是 ${pct(overall!)}。`,
      evidence: weak.slice(0, 2).map((x) => `${WD[x.d]}：${x.due} 项到期，完成率 ${pct(x.r!)}`),
      suggestion: {
        label: `把${days.map((d) => WD[d]).join('、')}的任务挪走`,
        detail: `「${mainGoal.title}」接下来落在${days.map((d) => WD[d]).join('、')}的任务，挪到最近的周六或周日。`,
        kind: 'move_weekday',
        goalId: mainGoal.id,
        weekdays: days,
      },
    });
  }

  // 3) 晚睡后的第二天，起床类习惯更容易失败 → 放宽高压日的标准
  const wakeHabit = s.habits.find((h) => /起床|早起/.test(h.title + h.target));
  if (wakeHabit) {
    const pairs = wakeHabit.logs
      .map((l) => ({ l, prev: s.journals.find((j) => j.date === addDays(l.date, -1)) }))
      .filter((x) => x.prev && diffDays(at, x.l.date) <= WINDOW);
    const afterLate = pairs.filter((x) => x.prev!.sleep?.late);
    const afterOk = pairs.filter((x) => x.prev!.sleep && !x.prev!.sleep.late);
    const fl = afterLate.length ? afterLate.filter((x) => !x.l.done).length / afterLate.length : 0;
    const fo = afterOk.length ? afterOk.filter((x) => !x.l.done).length / afterOk.length : 0;
    if (afterLate.length >= 3 && fl - fo >= 0.3) {
      const beds = afterLate.map((x) => x.prev!.sleep?.bedtime).filter(Boolean) as string[];
      const avgBed = beds.length ? beds.map(bedMinutes).reduce((a, b) => a + b, 0) / beds.length : 0;
      const relaxed = relaxTime(wakeHabit.target || wakeHabit.title, 30);
      out.push({
        id: 'late-wake',
        title: `前一晚晚睡，第二天「${wakeHabit.title}」基本做不到`,
        body: `晚睡后的 ${afterLate.length} 天里，有 ${afterLate.filter((x) => !x.l.done).length} 天没做到；正常入睡的日子失败率是 ${pct(fo)}。${beds.length ? `这些晚上平均入睡时间约 ${hhmm(avgBed)}。` : ''}`,
        evidence: afterLate.slice(0, 4).map((x) => `${label(x.prev!.date)} ${x.prev!.sleep?.bedtime || '晚'}睡 → 第二天${x.l.done ? '做到了' : '没做到'}${x.l.value ? `（${x.l.value}）` : ''}`),
        suggestion: relaxed
          ? { label: '晚睡后的第二天放宽标准', detail: `给「${wakeHabit.title}」加一条规则：前一晚晚于 23:30 睡，第二天的标准放宽到 ${relaxed}，算做到。`, kind: 'habit_relax', habitId: wakeHabit.id, value: relaxed }
          : undefined,
      });
    }
  }

  // 4) 运动后的第二天完成率更高 → 建议固定运动
  const sportDays = withJ.filter((x) => /跑步|跑了|健身|运动|游泳|打球|快走/.test(x.journal!.messages.filter((m) => m.role === 'user').map((m) => m.content).join('')));
  if (sportDays.length >= 2) {
    const next = sportDays.map((x) => stats.find((y) => y.date === addDays(x.date, 1))).filter(Boolean) as DayStat[];
    const rn = rate(next);
    if (rn !== null && overall !== null && rn - overall >= 0.2) {
      out.push({
        id: 'sport-next-day',
        title: '运动后的第二天，你的完成率更高',
        body: `运动后第二天的任务完成率是 ${pct(rn)}，整体是 ${pct(overall)}。可以考虑把运动固定下来。`,
        evidence: sportDays.slice(0, 4).map((x) => `${label(x.date)}：${x.journal!.events[0] || x.journal!.summary}`),
        suggestion: s.habits.some((h) => /跑|运动|健身/.test(h.title))
          ? undefined
          : { label: '新建“每周跑步 2 次”习惯', detail: `新建一个习惯并关联到${mainGoal ? `「${mainGoal.title}」` : '你的目标'}，固定在周二和周六。`, kind: 'new_habit', goalId: mainGoal?.id, value: '每周跑步 2 次' },
      });
    }
  }

  // 5) 同一目标的任务反复因为“不想做”被跳过 → 重新审视目标
  for (const g of s.goals.filter((x) => x.status === 'active')) {
    const unwilling = g.tasks.filter((t) => t.reason === 'unwilling' && t.due >= addDays(at, -WINDOW));
    if (unwilling.length >= 3) {
      out.push({
        id: `unwilling-${g.id}`,
        title: `「${g.title}」最近 ${unwilling.length} 次因为“不想做”没完成`,
        body: '连续不想做，往往不是时间问题，而是任务形式或目标本身需要调整。',
        evidence: unwilling.slice(0, 4).map((t) => `${label(t.due)}：${t.title}${t.reasonNote ? `（“${t.reasonNote}”）` : ''}`),
        suggestion: { label: '重新审视这个目标', detail: `为「${g.title}」安排一次 30 分钟的目标重审：它对你还重要吗？任务形式要不要换？`, kind: 'review_goal', goalId: g.id },
      });
    }
  }

  return out;
}

/** 每个目标最近几周受到的生活因素影响，显示在目标详情里 */
export function goalFactors(goalId: string, at = today()) {
  if (!db().profile.permissions.useJournal) return [];
  const g = db().goals.find((x) => x.id === goalId);
  if (!g) return [];
  const stats = [...dayStats(at, goalId).values()].filter((x) => x.due > 0);
  const factors: { label: string; detail: string }[] = [];
  const hi = stats.filter((x) => x.journal && x.journal.stress >= 4);
  const ok = stats.filter((x) => x.journal && x.journal.stress < 4);
  const rh = rate(hi), ro = rate(ok);
  if (rh !== null && ro !== null && ro - rh >= 0.2) factors.push({ label: '工作压力', detail: `高压日完成率 ${pct(rh)}，其他日子 ${pct(ro)}` });
  const late = stats.filter((x) => s_prevLate(x.date));
  const notLate = stats.filter((x) => !s_prevLate(x.date) && db().journals.some((j) => j.date === addDays(x.date, -1)));
  const rlate = rate(late), rnot = rate(notLate);
  if (rlate !== null && rnot !== null && rnot - rlate >= 0.2) factors.push({ label: '前一晚晚睡', detail: `晚睡后第二天完成率 ${pct(rlate)}，其他日子 ${pct(rnot)}` });
  const reasons = new Map<string, number>();
  for (const t of g.tasks) if (t.reason && t.due >= addDays(at, -WINDOW)) reasons.set(t.reason, (reasons.get(t.reason) || 0) + 1);
  const top = [...reasons.entries()].sort((a, b) => b[1] - a[1])[0];
  if (top) factors.push({ label: '没做的主要原因', detail: `${REASON_TEXT[top[0]]}（${top[1]} 次）` });
  return factors;
}

function s_prevLate(date: string) {
  return Boolean(db().journals.find((j) => j.date === addDays(date, -1))?.sleep?.late);
}

export const REASON_TEXT: Record<string, string> = { no_time: '时间不够', too_hard: '太难', unwilling: '不想做', unexpected: '意外情况', other: '其他' };

function hhmm(raw: number) {
  const m = ((Math.round(raw / 5) * 5) % 1440 + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** 从“07:00 前起床”里取出时间并放宽若干分钟 */
function relaxTime(text: string, minutes: number): string | null {
  const m = text.match(/(\d{1,2})[:：](\d{2})/);
  if (!m) return null;
  return hhmm(Number(m[1]) * 60 + Number(m[2]) + minutes);
}

/** 用户确认后，把规律的建议写回成长 */
export function applyPattern(patternId: string) {
  const s = db();
  const p = findPatterns().find((x) => x.id === patternId);
  if (!p?.suggestion) throw new Error('这条规律已经不成立了，刷新后再看看');
  const sg = p.suggestion;
  const at = today();
  const goal = sg.goalId ? s.goals.find((g) => g.id === sg.goalId) : undefined;
  const future = (g: Goal) => g.tasks.filter((t) => !t.rescheduled && t.status === 'todo' && t.due > at);
  let changed = 0;

  if (sg.kind === 'habit_relax' && sg.habitId && sg.value) {
    const h = s.habits.find((x) => x.id === sg.habitId);
    if (!h) throw new Error('习惯不存在');
    const rule = patternId === 'late-wake' ? `前一晚晚睡时放宽到 ${sg.value}` : /^\d/.test(sg.value) ? `压力大的第二天放宽到 ${sg.value}` : `压力大的日子做${sg.value}也算做到`;
    if (!h.target.includes(rule)) h.target = `${h.target || '完成即可'}；${rule}`;
    changed = 1;
  } else if (sg.kind === 'move_weekday' && goal && sg.weekdays) {
    for (const t of future(goal)) {
      if (!sg.weekdays.includes(dow(t.due))) continue;
      t.due = nextWeekend(t.due, goal.deadline);
      changed++;
    }
  } else if (sg.kind === 'lighten_stress_days' && goal) {
    // 每周最长的工作日任务挪到当周周末
    const weeks = new Map<string, Task[]>();
    for (const t of future(goal)) {
      const d = dow(t.due);
      if (d === 0 || d === 6) continue;
      const ws = addDays(t.due, -((d + 6) % 7));
      weeks.set(ws, [...(weeks.get(ws) || []), t]);
    }
    for (const list of weeks.values()) {
      const longest = list.sort((a, b) => b.estimateHours - a.estimateHours)[0];
      if (longest && longest.estimateHours > 1) {
        longest.due = nextWeekend(longest.due, goal.deadline);
        changed++;
      }
    }
  } else if (sg.kind === 'new_habit' && sg.value) {
    if (!s.habits.some((h) => h.title === sg.value)) {
      s.habits.push({ id: uid('h_'), title: sg.value, cue: '周二、周六下班后', target: '每次 30 分钟', goalId: goal?.id, createdAt: at, logs: [], redesigns: [] });
      changed = 1;
    }
  } else if (sg.kind === 'review_goal' && goal) {
    const m = goal.milestones.find((x) => at >= x.start && at <= x.end) || goal.milestones[goal.milestones.length - 1];
    goal.tasks.push({ id: uid('t_'), goalId: goal.id, milestoneId: m?.id || '', title: '花 30 分钟重新审视目标：写下继续或调整的理由', due: addDays(at, 1), estimateHours: 0.5, status: 'todo' });
    changed = 1;
  }
  if (goal) goal.tasks.sort((a, b) => a.due.localeCompare(b.due));
  s.meta.lastScan = now();
  return { changed, message: changed ? (sg.kind === 'new_habit' ? '已新建习惯' : `已调整 ${changed} 处`) : '没有需要调整的地方' };
}

/** 挪到同一周或下一周的周六（不超过截止日） */
function nextWeekend(due: string, deadline: string) {
  let d = due;
  for (let i = 0; i < 7; i++) {
    d = addDays(due, i);
    if (dow(d) === 6 || dow(d) === 0) break;
  }
  return d > deadline ? due : d;
}


