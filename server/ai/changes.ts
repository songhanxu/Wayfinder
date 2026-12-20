// 模型只修改副本。确认请求重新读取当前计划，核对版本后一次性提交。
import { createHash, randomUUID } from 'node:crypto';
import type { Goal } from '../../src/lib/types.ts';
import { db, save, spaceId } from '../db.ts';
import { sql, tx } from '../store/sqlite.ts';
import { performance } from './feedback.ts';
import { today } from '../../src/lib/date.ts';
import { milestoneFor } from './replan.ts';

type Change = { before: Goal[]; after: Goal[]; undoId?: string };
type Row = { id: string; payload: string };
const conflict = (message: string) => Object.assign(new Error(message), { status: 409 });
const canonical = (value: unknown) => JSON.stringify(value, (_, v) =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
export function revision(g: Goal) {
  return createHash('sha256').update(canonical(g)).digest('hex');
}

export function alignPlan(g: Goal) {
  const end = g.milestones.at(-1);
  const last = g.tasks.reduce((d,t) => !t.rescheduled && t.status === 'todo' && t.due > d ? t.due : d, g.deadline);
  if (last > g.deadline && g.deadlineType !== 'fixed') g.deadline = last;
  if (end) end.end = g.deadline;
  for (const t of g.tasks) {
    if (t.rescheduled || t.status !== 'todo') continue;
    if (t.due > g.deadline) t.due = g.deadline;
    t.milestoneId = milestoneFor(g,t.due) || t.milestoneId;
  }
  g.tasks.sort((a,b) => a.due.localeCompare(b.due));
}

export function describe(before: Goal, after: Goal) {
  const lines = ['「' + before.title + '」'];
  const fields = {title:'目标', why:'动机', deadline:'截止日', deadlineType:'截止方式', weeklyHours:'每周小时数'} as const;
  const display = (v: string | number) => v === 'fixed' ? '固定' : v === 'flexible' ? '可调整' : v || '未填';
  for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
    if (before[key] !== after[key]) lines.push(fields[key]+'：'+display(before[key] ?? '')+' → '+display(after[key] ?? ''));
  }
  const tasks = (g: Goal) => new Map(g.tasks.filter(t=>!t.rescheduled).map(t=>[t.id,t]));
  const a = tasks(before), b = tasks(after);
  const changes: string[] = [];
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(id), y = b.get(id);
    const label = (t: Goal['tasks'][number]) => t.due+' '+t.title+'（'+t.estimateHours+'h）';
    if (!x && y) changes.push('新增 '+label(y));
    else if (x && !y) changes.push('移出 '+label(x));
    else if (x && y && label(x)!==label(y)) changes.push(label(x)+' → '+label(y));
  }
  if (changes.length) lines.push('涉及 '+changes.length+' 项任务', ...changes);
  return lines.length > 1 ? lines.join('\n') : '';
}

function checkVersion(goals: Goal[]) {
  for (const g of goals) {
    const current = db().goals.find(x => x.id === g.id);
    if (!current || revision(current) !== revision(g)) throw conflict('计划已有变化，请重新生成预览');
  }
}

export function lastChange(goalId?: string): Change | undefined {
  const rows = sql().prepare('SELECT id,payload FROM plan_changes WHERE space_id=? AND applied IS NOT NULL ORDER BY rowid DESC').all(spaceId()) as Row[];
  for (const row of rows) {
    const {before,after} = JSON.parse(row.payload) as Change;
    if (goalId && !after.some(g=>g.id===goalId)) continue;
    if (goalId && after.length > 1) throw conflict('上次调整涉及多个目标，请退出单目标模式后再撤销');
    checkVersion(after);
    return {before:after, after:before, undoId:row.id};
  }
}

export function stage(change: Change, day: string) {
  checkVersion(change.before);
  const details = change.after.map((g,i)=>describe(change.before[i],g)).filter(Boolean);
  if (!details.length) return;
  const id = randomUUID();
  const reply = (change.undoId ? '撤销预览' : '计划调整预览')+' · 尚未执行\n'+details.join('\n\n')+'\n确认后生效，30 分钟内有效。';
  tx(sql(),()=>{
    sql().prepare('DELETE FROM plan_changes WHERE space_id=? AND applied IS NULL').run(spaceId());
    sql().prepare('INSERT INTO plan_changes(id,space_id,created,payload) VALUES(?,?,?,?)')
      .run(id,spaceId(),Date.now(),JSON.stringify({...change,day}));
  });
  return {previewId:id,reply};
}

export function remember(change: Change) {
  tx(sql(),()=>recordChange(change));
}

function recordChange(change: Change) {
  const conn = sql(), sid = spaceId();
  if (change.undoId) {
    if (!conn.prepare('DELETE FROM plan_changes WHERE space_id=? AND id=? AND applied IS NOT NULL').run(sid,change.undoId).changes)
      throw conflict('此次调整已撤销');
  } else {
    for (const [i,g] of change.after.entries()) {
      const before=change.before[i];
      const adj=g.adjustments[0];
      if (adj?.status==='accepted' && adj.id!==before.adjustments[0]?.id) adj.baseline=performance(before,today());
    }
    const now = Date.now();
    conn.prepare('INSERT INTO plan_changes VALUES(?,?,?,?,?)').run(randomUUID(),sid,now,now,JSON.stringify(change));
    conn.prepare('DELETE FROM plan_changes WHERE rowid IN (SELECT rowid FROM plan_changes WHERE space_id=? AND applied IS NOT NULL ORDER BY rowid DESC LIMIT -1 OFFSET 10)').run(sid);
  }
  db().meta.planUndo = undefined;
  save();
}

export function decide(id: string, accept: boolean) {
  return tx(sql(),()=>{
    const conn = sql();
    const row = conn.prepare('SELECT payload FROM plan_changes WHERE id=? AND space_id=? AND applied IS NULL AND created>=?')
      .get(id,spaceId(),Date.now()-1800000) as Row | undefined;
    if (!row) throw conflict('预览已失效或处理过，请重新生成');
    const change = JSON.parse(row.payload) as Change & {day:string};
    conn.prepare('DELETE FROM plan_changes WHERE id=?').run(id);
    if (accept) {
      checkVersion(change.before);
      for (const g of change.after) db().goals[db().goals.findIndex(x=>x.id===g.id)] = g;
      remember(change);
    }
    return {day:change.day,reply:accept ? (change.undoId ? '已撤销上次调整。' : '已按预览调整计划。') : '已取消，计划保持不变。'};
  });
}
