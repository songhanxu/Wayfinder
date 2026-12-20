import type { Goal } from '../../src/lib/types.ts';
import { addDays, diffDays, today } from '../../src/lib/date.ts';

// 按到期日统计，工时是任务估算值，不把未来任务和重新排期的旧任务计作失败。
export function performance(g:Goal, end:string, days=7) {
  const start=addDays(end,-days);
  const tasks=g.tasks.filter(t=>!t.rescheduled && t.due>=start && t.due<end);
  const done=tasks.filter(t=>t.status==='done' && (!t.doneAt || t.doneAt<end));
  const hours=done.reduce((n,t)=>n+t.estimateHours,0);
  return {start,endExclusive:end,due:tasks.length,done:done.length,hours,
    rate: tasks.length ? Math.round(100*done.length/tasks.length) : null};
}

export function feedback(g:Goal, at=today()) {
  const recent=performance(g,at);
  const previous=performance(g,addDays(at,-7));
  const last=g.adjustments.find(a=>a.status==='accepted');
  const baseline=last?.baseline;
  const elapsed=baseline ? diffDays(at,baseline.endExclusive) : -1;
  const after=baseline && elapsed>=7 && elapsed<=21 ? performance(g,addDays(baseline.endExclusive,7)) : undefined;
  const comparable=baseline && after && baseline.due>=3 && after.due>=3;
  const delta=comparable ? after.rate! - baseline.rate! : null;
  const evidence=[`近 7 天到期 ${recent.due} 项，完成 ${recent.done} 项`,`前 7 天到期 ${previous.due} 项，完成 ${previous.done} 项`];
  if (comparable) evidence.push(`上次调整前一周完成 ${baseline.done}/${baseline.due}，调整后一周完成 ${after.done}/${after.due}`);
  const low=recent.due>=3 && recent.rate!<60;
  const retry=low && delta!==null && delta<=0;
  const strategy=retry && last?.diagnosis.cause!=='too_hard' && g.tasks.some(t=>!t.rescheduled && t.status!=='done' && t.estimateHours>=2 && t.due>=recent.start && t.due<at)
    ? 'split' : low ? 'reduce' : 'keep';
  const capacity=Math.min(Math.max(1,g.weeklyHours),Math.max(1,Math.round((recent.hours+previous.hours)/(previous.due ? 2 : 1)*1.2)));
  const advice=strategy==='split' ? '上次调整后完成率没有提高，先拆分大任务，保留截止日。'
    : low ? `建议先把每周计划控制在 ${capacity} 小时以内，优先保留核心任务。`
    : delta!==null && delta>0 ? '调整后一周完成率有所提高，先保持当前节奏。' : '暂时保持当前安排。';
  return {goalId:g.id, recent,previous,baseline,after,delta,elapsed,capacity,strategy,evidence,advice};
}
