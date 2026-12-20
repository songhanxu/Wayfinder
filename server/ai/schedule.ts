import { addDays, fmt, weekStart } from '../../src/lib/date.ts';
import type { AppState, Insight } from '../../src/lib/types.ts';
import { performance } from './feedback.ts';

type Candidate = Omit<Insight,'id'|'createdAt'|'status'>;

// 与业务日期使用相同的本地时区。每次重新计算下个整点，避免按固定间隔累积偏移。
export function nextRun(clock:Date) {
  const next=new Date(clock);
  const hour=clock.getHours();
  if (hour>=21) next.setDate(next.getDate()+1);
  next.setHours(hour<8 || hour>=21 ? 8 : 21,0,0,0);
  return next;
}

export function dailyLimit(clock:Date) {
  const hour=clock.getHours();
  if (hour<8 || hour>=22) return 0;
  return hour<21 ? 1 : 2;
}

export function due(lastScan:string|undefined, clock:Date) {
  if (!dailyLimit(clock)) return false;
  const slot=new Date(clock);
  slot.setHours(clock.getHours()<21 ? 8 : 21,0,0,0);
  const previous=Date.parse(lastScan ?? '');
  return !Number.isFinite(previous) || previous<slot.getTime();
}

export function scheduledFindings(s:AppState,clock:Date):Candidate[] {
  const day=fmt(clock);
  const evening=clock.getHours()>=21;
  const goals=s.goals.filter(g=>g.status==='active');
  const tasks=goals.flatMap(g=>g.tasks.filter(t=>!t.rescheduled));
  const today=tasks.filter(t=>t.due===day);
  const open=today.filter(t=>t.status==='todo');
  const late=tasks.filter(t=>t.status==='todo' && t.due<day);
  const items:Candidate[]=[];
  const hours=open.reduce((sum,t)=>sum+t.estimateHours,0);
  const outstanding=(key:string)=>s.insights.some(i=>i.key===key && i.status==='new');
  if ((!evening || outstanding('schedule:load')) && (late.length || hours>Math.max(2,s.profile.weeklyHours/5) || open.length>=4)) {
    items.push({key:'schedule:load',kind:'nudge',severity:'warn',
      title:'今天先挑一件最重要的事',
      body:'今天还有 '+open.length+' 项，预计 '+Number(hours.toFixed(1))+' 小时，另有 '+late.length+' 项逾期。可以先做最重要的一项，再安排剩余时间。',
      evidence:[...late,...open].slice(0,4).map(t=>t.due+' · '+t.title),
      action:{type:'journal',label:'聊聊今天的安排'}});
  }

  // 周日晚看本周，周一补看上周。用同一个问题键，后续打卡会更新或收起建议。
  const sunday=clock.getDay()===0 && evening;
  if (sunday || clock.getDay()===1) {
    const end=sunday ? addDays(day,1) : weekStart(day);
    for (const g of goals) {
      if (g.deadline<end || g.adjustments.some(a=>a.status==='pending')) continue;
      const week=performance(g,end), previous=performance(g,addDays(end,-7));
      const next=g.tasks.filter(t=>!t.rescheduled && t.status==='todo' && t.due>=end && t.due<addDays(end,7));
      const load=next.reduce((n,t)=>n+t.estimateHours,0);
      if (load<=g.weeklyHours && (week.due<3 || week.rate!>=60 || !load)) continue;
      const target=Math.max(1,Math.min(g.weeklyHours,Math.ceil(week.hours*1.2) || g.weeklyHours));
      items.push({key:'weekly:'+g.id,kind:'goal_risk',severity:'warn',
        title:'「'+g.title+'」这一周怎么安排？',
        body:'从 '+end+' 起的 7 天已安排 '+next.length+' 项，约 '+Number(load.toFixed(1))+' 小时。建议先保留核心任务，'+
          (load>target?'把投入控制在 '+target+' 小时以内。':'把耗时最长的任务拆成小步骤。'),
        evidence:['本期完成 '+week.done+'/'+week.due+' 项','上期完成 '+previous.done+'/'+previous.due+' 项','每周预算 '+g.weeklyHours+' 小时'],
        action:{type:'replan',targetId:g.id,label:'查看计划'}});
    }
  }
  const last=s.journals.map(j=>j.date).filter(d=>d<=day).sort().pop();
  const gap=last && last<=addDays(day,-3);
  if ((evening || outstanding('nudge:journal')) && s.profile.permissions.useJournal && last!==day &&
      (today.some(t=>t.status!=='done') || late.length || gap)) {
    items.push({key:'nudge:journal',kind:'nudge',severity:'info',title:today.length?'今天有哪些事没按计划进行？':'花几分钟回顾一下近况？',
      body:!today.length ? (late.length?'还有 '+late.length+' 项逾期，可以记下遇到的困难。':'上次复盘是 '+last+'，可以记下这几天的变化。') :
        '今天到期的 '+today.length+' 项中完成了 '+today.filter(t=>t.status==='done').length+' 项，还有 '+late.length+' 项逾期。可以记下阻碍，明天再调整。',
      evidence:today.filter(t=>t.status!=='done').slice(0,3).map(t=>t.title),
      action:{type:'journal',label:'开始今日复盘'}});
  }
  return items;
}
