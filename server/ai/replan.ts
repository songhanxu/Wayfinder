// 在复盘聊天里直接改计划：挪日期、整体顺延、移出、简化、拆分。每次改动都可以“撤销”，并记进航线修正记录。

import type { Adjustment, BlockReason, DiagnosisCause, Goal, Task } from '../../src/lib/types.ts';
import { addDays, diffDays, today, weekStart, weekday } from '../../src/lib/date.ts';
import { db, save, uid } from '../db.ts';
import { overlap } from '../text.ts';

export type PlanOp =
  | { op: 'move'; taskId: string; due: string }
  | { op: 'shift'; goalId?: string; from?: string; to?: string; days: number }
  | { op: 'drop'; taskId: string }
  | { op: 'edit'; taskId: string; title?: string; estimateHours?: number }
  | { op: 'add'; goalId: string; title: string; due: string; estimateHours?: number };

const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const label = (d: string) => `${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日${weekday(d)}`;

/** 可以调整的任务：进行中目标里没完成、没被移出的，过去一周到未来四周 */
function adjustable(date: string): (Task & { goal: Goal })[] {
  const out: (Task & { goal: Goal })[] = [];
  for (const g of db().goals) {
    if (g.status !== 'active') continue;
    for (const t of g.tasks) {
      const d = diffDays(t.due, date);
      if (t.status === 'todo' && !t.rescheduled && d >= -7 && d <= 28) out.push({ ...t, goal: g });
    }
  }
  return out.sort((a, b) => a.due.localeCompare(b.due));
}

/** 给模型看的计划：方括号里是 id */
export function planText(date: string): string {
  const goals = db().goals.filter((g) => g.status === 'active');
  if (!goals.length) return '无';
  const head = goals.map((g) => `[${g.id}]「${g.title}」截止 ${g.deadline}（${g.deadlineType === 'fixed' ? '截止日不能改' : '截止日可以顺延'}）`).join('\n');
  const tasks = adjustable(date).slice(0, 40).map((t) => `[${t.id}] ${t.due}${weekday(t.due)}「${t.title}」${t.estimateHours}h（${t.goal.title}）${t.due < date ? ' 逾期' : ''}`).join('\n');
  return `${head}\n未完成的任务：\n${tasks || '无'}`;
}

function findTask(id: string): { g: Goal; t: Task } | null {
  for (const g of db().goals) {
    const t = g.tasks.find((x) => x.id === id);
    if (t) return { g, t };
  }
  return null;
}

function milestoneFor(g: Goal, due: string): string {
  const m = g.milestones.find((x) => due >= x.start && due <= x.end) || (due > (g.milestones.at(-1)?.end || '') ? g.milestones.at(-1) : g.milestones[0]);
  return m?.id || '';
}

/** 截止日不能改的目标，任务不能排到截止日之后 */
function clampDue(g: Goal, due: string, date: string): { due: string; clamped: boolean } {
  let d = due < date ? date : due;
  if (g.deadlineType === 'fixed' && d > g.deadline) return { due: g.deadline, clamped: true };
  return { due: d, clamped: false };
}

/** 执行改动；返回给用户看的改动说明。会先保存快照以便撤销 */
export function applyPlanOps(ops: PlanOp[], date = today(), why = '', reason?: BlockReason): string[] {
  const s = db();
  const before: Record<string, Task[]> = {};
  const touch = (g: Goal) => { if (!before[g.id]) before[g.id] = g.tasks.map((t) => ({ ...t })); };
  const changes: string[] = [];
  const byGoal: Record<string, string[]> = {};
  const note = (g: Goal, text: string) => { changes.push(text); (byGoal[g.id] ||= []).push(text); };

  for (const op of ops.slice(0, 20)) {
    if (!op || typeof op !== 'object') continue;
    if (op.op === 'move' && isDate(op.due)) {
      const f = findTask(op.taskId);
      if (!f || f.t.status !== 'todo' || f.t.rescheduled) continue;
      const { due, clamped } = clampDue(f.g, op.due, date);
      if (due === f.t.due) continue;
      touch(f.g);
      const from = f.t.due;
      f.t.due = due;
      f.t.milestoneId = milestoneFor(f.g, due) || f.t.milestoneId;
      note(f.g, `「${f.t.title}」从 ${label(from)} 挪到 ${label(due)}${clamped ? '（考试日不能改，排在了截止当天）' : ''}`);
    } else if (op.op === 'shift' && Number.isFinite(op.days) && op.days !== 0) {
      const days = Math.max(-14, Math.min(28, Math.round(op.days)));
      const from = isDate(op.from) ? op.from : date;
      const to = isDate(op.to) ? op.to : '9999-12-31';
      for (const g of s.goals) {
        if (g.status !== 'active' || (op.goalId && g.id !== op.goalId)) continue;
        const ts = g.tasks.filter((t) => t.status === 'todo' && !t.rescheduled && t.due >= from && t.due <= to);
        if (!ts.length) continue;
        touch(g);
        let clamped = 0;
        for (const t of ts) {
          const r = clampDue(g, addDays(t.due, days), date);
          if (r.clamped) clamped++;
          t.due = r.due;
          t.milestoneId = milestoneFor(g, t.due) || t.milestoneId;
        }
        let extended = '';
        // 截止日可以顺延的目标：任务排过了截止日，就把截止日一起往后挪
        if (g.deadlineType !== 'fixed' && days > 0) {
          const last = ts.reduce((m, t) => (t.due > m ? t.due : m), g.deadline);
          if (last > g.deadline) {
            g.deadline = last;
            const lm = g.milestones.at(-1);
            if (lm && lm.end < last) lm.end = last;
            extended = `，截止日顺延到 ${label(last)}`;
          }
        }
        note(g, `「${g.title}」${from === date && to === '9999-12-31' ? '之后' : `${label(from)}${to === '9999-12-31' ? '起' : `到${label(to)}`}`}的 ${ts.length} 项任务${days > 0 ? `往后推 ${days} 天` : `提前 ${-days} 天`}${extended}${clamped ? `（考试日不能改，${clamped} 项压在了截止当天，可能要再减量）` : ''}`);
      }
    } else if (op.op === 'drop') {
      const f = findTask(op.taskId);
      if (!f || f.t.status !== 'todo' || f.t.rescheduled) continue;
      touch(f.g);
      f.t.rescheduled = true;
      f.t.dropped = true;
      note(f.g, `「${f.t.title}」移出了计划`);
    } else if (op.op === 'edit') {
      const f = findTask(op.taskId);
      if (!f || f.t.status !== 'todo' || f.t.rescheduled) continue;
      const title = typeof op.title === 'string' ? op.title.trim().slice(0, 200) : '';
      const hours = Number(op.estimateHours);
      const parts: string[] = [];
      touch(f.g);
      if (title && title !== f.t.title) { parts.push(`改成「${title}」`); }
      if (Number.isFinite(hours) && hours > 0 && hours !== f.t.estimateHours) parts.push(`预计 ${f.t.estimateHours}h → ${Math.min(8, hours)}h`);
      if (!parts.length) continue;
      const old = f.t.title;
      if (title) f.t.title = title;
      if (Number.isFinite(hours) && hours > 0) f.t.estimateHours = Math.min(8, Math.round(hours * 2) / 2);
      note(f.g, `「${old}」${parts.join('，')}`);
    } else if (op.op === 'add' && typeof op.title === 'string' && op.title.trim()) {
      const g = s.goals.find((x) => x.id === op.goalId && x.status === 'active');
      if (!g) continue;
      touch(g);
      const { due } = clampDue(g, isDate(op.due) ? op.due : date, date);
      const t: Task = { id: uid('t_'), goalId: g.id, milestoneId: milestoneFor(g, due), title: op.title.trim().slice(0, 200), due, estimateHours: Math.min(8, Math.max(0.5, Number(op.estimateHours) || 1)), status: 'todo' };
      g.tasks.push(t);
      note(g, `新增「${t.title}」，排在 ${label(due)}`);
    }
  }
  if (!changes.length) return [];

  // 记进航线修正记录，和“分析原因并调整计划”的结果放在一起
  const adjustmentIds: Record<string, string> = {};
  const cause: DiagnosisCause = reason === 'too_hard' ? 'too_hard' : reason === 'no_time' || reason === 'unexpected' ? 'no_time' : 'other';
  for (const [gid, list] of Object.entries(byGoal)) {
    const g = s.goals.find((x) => x.id === gid)!;
    g.tasks.sort((a, b) => a.due.localeCompare(b.due));
    const adj: Adjustment = {
      id: uid('adj_'),
      createdAt: new Date().toISOString(),
      trigger: '复盘对话',
      diagnosis: { cause, explanation: why || '在复盘时提出调整', evidence: why ? [why] : [] },
      proposal: { summary: list.length === 1 ? list[0] : `调整了 ${list.length} 处安排`, changes: list, removeTaskIds: [], addTasks: [] },
      status: 'accepted',
    };
    g.adjustments.unshift(adj);
    adjustmentIds[gid] = adj.id;
  }
  s.meta.planUndo = { at: new Date().toISOString(), summary: changes, tasks: before, adjustmentIds };
  save();
  return changes;
}

/** 撤销最近一次聊天改计划（30 分钟内） */
export function undoPlan(): string[] | null {
  const s = db();
  const u = s.meta.planUndo;
  if (!u || Date.now() - Date.parse(u.at) > 30 * 60 * 1000) return null;
  for (const [gid, tasks] of Object.entries(u.tasks)) {
    const g = s.goals.find((x) => x.id === gid);
    if (!g) continue;
    // 只恢复当时的安排；之后打的勾保留
    const doneNow = new Map(g.tasks.filter((t) => t.status === 'done').map((t) => [t.id, t]));
    g.tasks = tasks.map((t) => doneNow.get(t.id) || t);
    const aid = u.adjustmentIds[gid];
    g.adjustments = g.adjustments.filter((a) => a.id !== aid);
  }
  s.meta.planUndo = undefined;
  save();
  return u.summary;
}

export const UNDO_INTENT = /^(?:不对|不要了|算了)?[，,\s]*(?:撤销|撤回|改回去|改回来|恢复原来|还原|恢复一下|帮我撤销|刚才的不要了)/;

// ---------------- 无大模型时的规则兜底 ----------------

const PLAN_VERB = /(挪|推|延|顺延|往后|改到|换到|放到|移到|调到|提前|不做了|删掉|去掉|移出|拿掉|取消|简化|减量|太难|拆)/;
const CN: Record<string, number> = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const WD: Record<string, number> = { 一: 0, 二: 1, 三: 2, 四: 3, 五: 4, 六: 5, 日: 6, 天: 6 };

function parseDays(text: string): number | null {
  const m = text.match(/(\d+|[一两二三四五六七八九十])\s*(天|周|个?星期)/);
  if (m) {
    const n = /\d/.test(m[1]) ? Number(m[1]) : CN[m[1]];
    return m[2] === '天' ? n : n * 7;
  }
  if (/一周|一个星期/.test(text)) return 7;
  return null;
}

/** “挪到明天/后天/周五/下周二” */
function parseTarget(text: string, date: string): string | null {
  const m = text.match(/(?:挪|推|改|换|放|移|调|延)(?:到|至)\s*(明天|后天|大后天|今天|(下)?(?:周|星期|礼拜)([一二三四五六日天])|周末|下周)/);
  if (!m) return null;
  if (m[1] === '今天') return date;
  if (m[1] === '明天') return addDays(date, 1);
  if (m[1] === '后天') return addDays(date, 2);
  if (m[1] === '大后天') return addDays(date, 3);
  const ws = weekStart(date);
  if (m[1] === '周末') return addDays(ws, 5) >= date ? addDays(ws, 5) : addDays(ws, 12);
  if (m[1] === '下周') return addDays(ws, 7);
  const idx = WD[m[3]];
  let d = addDays(ws, idx + (m[2] ? 7 : 0));
  if (!m[2] && d < date) d = addDays(d, 7);
  return d;
}

export function rulePlanOps(text: string, date: string): PlanOp[] {
  if (!PLAN_VERB.test(text)) return [];
  const tasks = adjustable(date);
  // 提到了具体任务：按标题相似度找
  // 每周重复的任务标题相同：同名的只取最近的一项
  const seen = new Set<string>();
  const named = tasks.filter((t) => {
    if (overlap(text, t.title) < Math.max(2, Math.ceil((t.title.length - 1) * 0.3)) || seen.has(t.title)) return false;
    seen.add(t.title);
    return true;
  });
  const todayTasks = tasks.filter((t) => t.due <= date);
  const scope = named.length ? named : /今天的?(任务|安排|计划)|今天(的)?(这个|那个)/.test(text) ? todayTasks : [];
  const target = parseTarget(text, date);
  const days = parseDays(text);

  if (/(不做了|删掉|去掉|移出|拿掉|取消)/.test(text) && scope.length) return scope.map((t) => ({ op: 'drop', taskId: t.id }));
  if (target && scope.length) return scope.map((t) => ({ op: 'move', taskId: t.id, due: target }));
  if (days && scope.length) return scope.map((t) => ({ op: 'move', taskId: t.id, due: addDays(t.due, /提前/.test(text) ? -days : days) }));
  // 没指明任务：“这周出差，计划往后推两天”→ 整体顺延
  if (days && /(往后|推迟|延后|顺延|推|挪|延)/.test(text)) {
    const from = /下周/.test(text) ? addDays(weekStart(date), 7) : date;
    return [{ op: 'shift', from, days: /提前/.test(text) ? -days : days }];
  }
  if (target && /(计划|安排|任务|都)/.test(text)) {
    return todayTasks.map((t) => ({ op: 'move', taskId: t.id, due: target }));
  }
  return [];
}

/** 看起来想改计划，但规则没法确定怎么改 */
export function looksLikeReplan(text: string): boolean {
  return PLAN_VERB.test(text) && /(任务|计划|安排|这周|下周|明天|挪|推|拆|简化|太难)/.test(text);
}
