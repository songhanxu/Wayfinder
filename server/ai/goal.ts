// 目标分析与智能拆解：可行性分析 → 阶段里程碑 → 每周任务。

import type { Goal, Milestone, Task, Feasibility, Profile } from '../../src/lib/types.ts';
import { addDays, diffDays, parse, today, weekStart } from '../../src/lib/date.ts';
import { chatJSON, type GenerateJSON } from '../llm.ts';
import { db, uid, now, userContext } from '../db.ts';
import { isEnglish } from '../i18n.ts';
import { clamp, overlap } from '../text.ts';

export interface GoalInput {
  title: string;
  why?: string;
  deadline: string;
  deadlineType?: 'fixed' | 'flexible';
  weeklyHours?: number;
}

/** 截止日看起来是考试、比赛这类不能改的日子 */
export function looksFixed(title: string): boolean {
  return /考|试|雅思|托福|证|比赛|马拉松|半马|全马|答辩|面试|deadline|截止|上线|发布/i.test(title);
}

interface Template {
  match: RegExp;
  /** 完成此类目标大约需要的投入小时数 */
  hours: number;
  keywords: string[];
  phases: { title: string; share: number; tasks: string[] }[];
}

const TEMPLATES: Template[] = [
  {
    match: /跳槽|面试|年薪|offer|晋升|转岗|求职|找工作|薪资/,
    hours: 260,
    keywords: ['面试', '简历', '项目', '刷题', '投递', 'offer', '算法', '复盘', '学习'],
    phases: [
      { title: '盘点现状，明确方向', share: 0.1, tasks: ['梳理过往项目，写出 3 个 STAR 案例', '调研 10 个目标岗位的 JD，整理能力要求清单', '对照清单评估差距，选定 2 个重点补强方向'] },
      { title: '补强核心能力', share: 0.4, tasks: ['系统学习重点方向一，完成一个章节并做笔记', '算法/专业题练习 5 道并复盘', '输出一篇技术或业务总结', '在当前工作中争取一项有挑战的任务', '系统学习重点方向二，完成一个章节'] },
      { title: '打磨简历与代表作', share: 0.2, tasks: ['完成简历初稿并请 1 位同行点评', '把代表项目整理成可展示的成果与数据', '根据反馈修改简历第二版'] },
      { title: '模拟面试训练', share: 0.2, tasks: ['完成 1 次模拟面试并复盘', '准备 10 个高频行为面试问题的回答', '梳理薪资期望与谈判底线'] },
      { title: '投递、面试与决策', share: 0.1, tasks: ['投递 5 家目标公司', '跟进面试反馈并做复盘', '对比 offer，完成最终决策'] },
    ],
  },
  {
    match: /英语|雅思|托福|日语|考研|考试|证书|考证|四六级|CPA|PMP/i,
    hours: 300,
    keywords: ['单词', '听力', '阅读', '写作', '口语', '模考', '真题', '复习', '刷题'],
    phases: [
      { title: '摸底诊断', share: 0.1, tasks: ['完成一套真题摸底，记录各项得分', '整理薄弱项清单并确定备考资料'] },
      { title: '夯实基础', share: 0.35, tasks: ['背诵核心词汇 300 个', '精听/精读 3 篇材料并整理笔记', '完成基础章节练习一组'] },
      { title: '专项突破', share: 0.3, tasks: ['薄弱项专项练习 2 组', '写作/口语练习 1 篇并对照范文修改', '错题整理与复盘'] },
      { title: '模考冲刺', share: 0.25, tasks: ['完成 1 套限时模考', '分析模考失分点并针对性练习', '调整作息，模拟考试时间段'] },
    ],
  },
  {
    match: /减肥|减脂|健身|跑步|马拉松|体重|运动|增肌|体脂/,
    hours: 120,
    keywords: ['跑步', '训练', '运动', '饮食', '体重', '健身', '拉伸', '睡眠'],
    phases: [
      { title: '建立基线', share: 0.15, tasks: ['记录体重、体脂与一周饮食', '完成 3 次 30 分钟低强度运动'] },
      { title: '养成运动节奏', share: 0.45, tasks: ['完成 3 次有氧训练', '完成 2 次力量训练', '控制晚餐，记录饮食 5 天'] },
      { title: '提升强度', share: 0.4, tasks: ['完成 1 次长距离/高强度训练', '复测体重体脂并调整计划', '保持每周 4 次训练'] },
    ],
  },
  {
    match: /存钱|攒钱|理财|首付|财务自由|储蓄|还贷|投资/,
    hours: 60,
    keywords: ['记账', '预算', '存', '理财', '支出', '投资', '储蓄'],
    phases: [
      { title: '摸清现金流', share: 0.2, tasks: ['整理近 3 个月收支，分类记账', '列出可削减的非必要支出'] },
      { title: '建立储蓄机制', share: 0.4, tasks: ['设置发薪日自动转存', '本周记账并对照预算', '完成一次理财基础知识学习'] },
      { title: '优化与复盘', share: 0.4, tasks: ['月度收支复盘', '评估投资组合风险与收益', '调整下阶段储蓄目标'] },
    ],
  },
  {
    match: /读书|阅读|写作|博客|副业|公众号|作品|画|视频|技能|学会|掌握/,
    hours: 150,
    keywords: ['阅读', '读', '写', '练习', '作品', '学习', '输出', '课程'],
    phases: [
      { title: '确定路径与资料', share: 0.15, tasks: ['选定学习资料与路线图', '设定每周固定的练习时间段'] },
      { title: '持续输入与练习', share: 0.55, tasks: ['完成一个学习单元', '完成一次刻意练习并记录问题', '输出一份笔记或小作品'] },
      { title: '输出成果', share: 0.3, tasks: ['完成一个完整作品', '公开分享并收集反馈', '根据反馈迭代作品'] },
    ],
  },
];

const GENERIC: Template = {
  match: /.*/,
  hours: 150,
  keywords: ['完成', '学习', '练习', '计划'],
  phases: [
    { title: '明确标准与现状', share: 0.15, tasks: ['写下“达成目标”的具体衡量标准', '评估当前距离目标的差距'] },
    { title: '集中推进', share: 0.6, tasks: ['完成本周最关键的一项推进工作', '记录遇到的阻碍并寻找解决办法', '向一位有经验的人请教'] },
    { title: '收尾与验证', share: 0.25, tasks: ['对照衡量标准检验成果', '复盘整个过程，总结经验'] },
  ],
};

/** 只给近期生成具体任务，远期任务在推进过程中滚动生成 */
const CONCRETE_WEEKS = 16;

function horizonOf(days: number): Goal['horizon'] {
  if (days <= 120) return 'short';
  if (days <= 400) return 'mid';
  return 'long';
}

function fallbackFeasibility(input: GoalInput, t: Template, profile: Profile, weeks: number, weeklyHours: number): Feasibility {
  const available = weeks * weeklyHours;
  const need = t.hours * (weeks > 52 ? Math.min(weeks / 52, 3) : 1);
  const ratio = available / need;
  let score = clamp(Math.round(35 + 45 * Math.min(ratio, 1.4) / 1.4), 20, 90);
  const strengths: string[] = [];
  const gaps: string[] = [];
  const risks: string[] = [];

  if (profile.yearsExp >= 3) strengths.push(`有 ${profile.yearsExp} 年工作经验，可以复用已有项目积累`);
  if (profile.skills.length) strengths.push(`已有技能：${profile.skills.slice(0, 3).join('、')}`);
  strengths.push(`每周可投入约 ${weeklyHours} 小时，共约 ${Math.round(available)} 小时`);

  if (ratio < 1) gaps.push(`按经验此类目标约需 ${Math.round(need)} 小时，当前可投入时间只有约 ${Math.round(ratio * 100)}%`);

  const salary = input.title.match(/(\d+)\s*[wW万]/);
  if (profile.permissions.useFinance && salary && profile.annualIncome != null && profile.annualIncome > 0) {
    const target = Number(salary[1]);
    const mult = target / profile.annualIncome;
    if (mult > 1.5) {
      score -= weeks < 104 ? 15 : 8;
      gaps.push(`目标年薪 ${target} 万是当前 ${profile.annualIncome} 万的 ${mult.toFixed(1)} 倍，通常需要职级或赛道的跃迁`);
      risks.push('单纯跳槽涨幅一般在 20%–40%，可能需要两次跳槽或晋升配合');
    } else {
      strengths.push(`目标年薪是当前的 ${mult.toFixed(1)} 倍，在常见跳槽涨幅区间内`);
    }
  }
  risks.push('工作忙碌期容易打断计划，需要预留缓冲周');
  if (input.deadlineType === 'fixed') risks.push('截止日不能改：落后时只能缩小范围，越早发现越主动');
  if (weeks > 52) risks.push('周期较长，中途目标可能变化，建议每季度复盘一次');
  score = clamp(score, 15, 92);
  const verdict = score >= 70 ? '可行，按计划推进有较大把握' : score >= 50 ? '有挑战，需要稳定投入并及时调整' : '难度较高，建议延长周期或拆小目标';
  return { score, verdict, strengths, gaps, risks };
}

const GENERIC_EN: Template = {
  match: /.*/,
  minHours: 60,
  keywords: ['goal', 'plan', 'milestone', 'review'],
  phases: [
    { title: 'Foundation & Setup', share: 0.3, tasks: ['Break down key milestones and core references', 'Complete first hands-on practice session', 'Identify top gaps and blockers'] },
    { title: 'Core Execution', share: 0.5, tasks: ['Focus on the highest-impact weekly milestone', 'Complete one deliberate practice block', 'Review progress and refine next week'] },
    { title: 'Final Polish & Delivery', share: 0.2, tasks: ['Run a full end-to-end check', 'Close remaining gaps and polish output', 'Final review and wrap-up'] },
  ],
};

function buildFallback(input: GoalInput, profile: Profile): Omit<Goal, 'id' | 'createdAt'> {
  const start = today();
  const actualDays = Math.max(1, diffDays(input.deadline, start));
  const weeks = Math.max(1, Math.ceil(actualDays / 7));
  const weeklyHours = input.weeklyHours || profile.weeklyHours || 8;
  const en = isEnglish();
  const t = en ? GENERIC_EN : (TEMPLATES.find((x) => x.match.test(input.title + (input.why || ''))) || GENERIC);

  // 短周期自动压缩阶段数，确保所有阶段严格满足 start <= end <= deadline 且顺序递增
  const selectedPhases = actualDays < 10
    ? [t.phases[0]]
    : actualDays < 21 && t.phases.length >= 2
      ? [t.phases[0], t.phases[t.phases.length - 1]]
      : t.phases;
  const shareSum = selectedPhases.reduce((n, p) => n + p.share, 0) || 1;
  const totalSlots = actualDays + 1; // 含起止两天
  let cursor = start;
  const milestones: Milestone[] = selectedPhases.map((p, i) => {
    const remainingPhases = selectedPhases.length - 1 - i;
    const remainingDays = Math.max(0, diffDays(input.deadline, cursor));
    let end: string;
    if (i === selectedPhases.length - 1) {
      end = input.deadline < cursor ? cursor : input.deadline;
    } else {
      const targetSpan = Math.max(1, Math.round((totalSlots * p.share) / shareSum));
      const maxSpan = Math.max(1, remainingDays + 1 - remainingPhases);
      const span = Math.min(targetSpan, maxSpan);
      end = addDays(cursor, span - 1);
      if (end > input.deadline) end = input.deadline;
    }
    const m: Milestone = { id: uid('m_'), title: p.title, level: 'phase', start: cursor, end };
    cursor = end < input.deadline ? addDays(end, 1) : input.deadline;
    return m;
  });

  const perWeek = clamp(Math.round(weeklyHours / 2.5), 1, 4);
  const est = Math.max(0.5, Math.round((weeklyHours / perWeek) * 2) / 2);
  const tasks: Task[] = [];
  const counters = new Map<string, number>();
  const first = weekStart(start);
  for (let w = 0; w < Math.min(weeks, CONCRETE_WEEKS); w++) {
    const ws = addDays(first, w * 7);
    for (let k = 0; k < perWeek; k++) {
      const due = addDays(ws, Math.min(6, 1 + k * 2));
      if (due < start || due > input.deadline) continue;
      const mi = milestones.findIndex((m) => due >= m.start && due <= m.end);
      const idx = mi < 0 ? milestones.length - 1 : mi;
      const phase = selectedPhases[idx];
      const n = counters.get(phase.title) || 0;
      counters.set(phase.title, n + 1);
      tasks.push({ id: uid('t_'), goalId: '', milestoneId: milestones[idx].id, title: phase.tasks[n % phase.tasks.length], due, estimateHours: est, status: 'todo' });
    }
  }
  // 极短周期若未命中周内槽位，至少生成 1 项截止日之前的任务
  if (!tasks.length) {
    const phase = selectedPhases[0];
    tasks.push({ id: uid('t_'), goalId: '', milestoneId: milestones[0].id, title: phase.tasks[0], due: start, estimateHours: est, status: 'todo' });
  }

  return {
    title: input.title,
    why: input.why || '',
    horizon: horizonOf(actualDays),
    deadline: input.deadline,
    deadlineType: input.deadlineType || (looksFixed(input.title) ? 'fixed' : 'flexible'),
    status: 'active',
    weeklyHours,
    feasibility: fallbackFeasibility(input, t, profile, weeks, weeklyHours),
    milestones,
    tasks,
    adjustments: [],
    keywords: t.keywords,
  };
}

interface LLMWeekly {
  title: string;
  estimateHours: number;
  /** 1=周一 … 7=周日 */
  weekday: number;
}

interface LLMPlan {
  feasibility: Feasibility;
  keywords: string[];
  milestones: { title: string; start: string; end: string; weekly: LLMWeekly[]; oneOff?: { title: string; due: string; estimateHours: number }[] }[];
}

// Never push a generated task into a different week or beyond the deadline.
function openDay(profile: Profile, due: string, start: string, end: string) {
  const ws = weekStart(due);
  return (profile.availableDays ?? [1,2,3,4,5,6,7]).map(n => addDays(ws,n-1))
    .filter(d => d >= start && d <= end && (!profile.awayUntil || d > profile.awayUntil))
    .sort((a,b)=>Math.abs(diffDays(a,due))-Math.abs(diffDays(b,due)))[0];
}

export async function planGoal(input: GoalInput, profile: Profile, generateJSON: GenerateJSON = chatJSON): Promise<Goal> {
  const goal = await generateGoal(input,profile,generateJSON);
  if (!profile.availableDays && !profile.awayUntil) return goal;
  const before = goal.tasks.length;
  goal.tasks = goal.tasks.filter(t=>{
    const day = openDay(profile,t.due,today(),goal.deadline);
    if (!day) return false;
    t.due = day;
    t.milestoneId = goal.milestones.find(m=>day>=m.start && day<=m.end)?.id ?? t.milestoneId;
    return true;
  }).sort((a,b)=>a.due.localeCompare(b.due));
  if (!goal.tasks.length) throw Object.assign(new Error('期限内没有可用排期，请调整每周可用日或休假日期'), {status:400});
  if (before > goal.tasks.length) goal.feasibility.risks.unshift('因休假或无可用日，未安排 '+(before-goal.tasks.length)+' 项，请核对范围');
  return goal;
}

async function generateGoal(input: GoalInput, profile: Profile, generateJSON: GenerateJSON = chatJSON): Promise<Goal> {
  const base = buildFallback(input, profile);
  const start = today();
  const llm = await generateJSON<LLMPlan>(
    `你是一位务实的备考与目标教练，用户是一边上班一边准备这个目标的人。根据用户背景分析目标的可行性，并把目标拆解成阶段和每周的固定安排。
要求：
- feasibility.score 为 0-100 的整数，verdict 一句话结论（30 字以内）；strengths/gaps/risks 各 2-4 条，必须结合用户的真实背景，不要空话。
- milestones 3-5 个，按时间顺序首尾相接覆盖从 ${start} 到截止日；start/end 用 YYYY-MM-DD。
- 每个阶段给出 weekly：这个阶段里每周重复做的 2-4 项任务。weekday 是安排在周几（1=周一，7=周日），工作日晚上的任务单次不超过 1.5 小时，较长的任务放在周末。
  每个阶段 weekly 的总时长必须接近但不超过用户每周可投入时间。
- oneOff：这个阶段里只做一次的关键任务（例如摸底测试、全真模考），0-2 项，due 必须在阶段日期内，同样计入当周时长。
- 任务要具体可验证（动词开头，有数量或产出），estimateHours 为小时数。
- keywords 给出 8-12 个用户在日常聊天中提到进展时可能用到的短词（2-4 个字，例如“精听”“模考”）。
输出格式：{"feasibility":{"score":0,"verdict":"","strengths":[],"gaps":[],"risks":[]},"keywords":[],"milestones":[{"title":"","start":"","end":"","weekly":[{"title":"","estimateHours":1,"weekday":2}],"oneOff":[{"title":"","due":"","estimateHours":2}]}]}`,
    `${userContext(input.title)}\n\n目标：${input.title}\n动机：${input.why || '未说明'}\n截止日期：${input.deadline}（${base.deadlineType === 'fixed' ? '固定日期，不能改' : '可以调整'}）\n可用日：${profile.availableDays?.join(",") || "不限"}，时段：${profile.timeWindow || "不限"}，每周计划投入：${base.weeklyHours} 小时\n今天：${start}（周${'日一二三四五六'[parse(start).getDay()]}）`,
  );
  const goalId = uid('g_');
  const plan = llm ? sanitizePlan(llm, goalId, start, input.deadline, base.weeklyHours) : null;
  if (plan) {
    return {
      ...base,
      generationSource: 'ai',
      id: goalId,
      createdAt: now(),
      feasibility: plan.feasibility,
      keywords: plan.keywords.length ? plan.keywords : base.keywords,
      milestones: plan.milestones,
      tasks: plan.tasks,
    };
  }
  return { ...base, generationSource: 'rules', id: goalId, createdAt: now(), tasks: base.tasks.map((t) => ({ ...t, goalId })) };
}

const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const strList = (v: unknown, max: number, len = 120) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).map((x) => (x as string).trim().slice(0, len)).slice(0, max) : []);

/**
 * 校验并展开大模型给出的计划：阶段首尾相接覆盖到截止日；每周固定任务按阶段展开到具体日期；
 * 每周总时长不超过可投入时间的 1.25 倍；数量有上限。不合格（例如大部分周没有任务）返回 null，走规则引擎
 */
function sanitizePlan(llm: LLMPlan, goalId: string, start: string, deadline: string, weeklyHours: number) {
  const f = llm.feasibility;
  if (!f || !Array.isArray(llm.milestones) || !llm.milestones.length) return null;
  const clampDate = (d: unknown, fallback: string) => (isDate(d) ? (d < start ? start : d > deadline ? deadline : d) : fallback);
  const cap = weeklyHours * 1.25;
  const lastConcrete = addDays(weekStart(start), CONCRETE_WEEKS * 7 - 1);
  const milestones: Milestone[] = [];
  const tasks: Task[] = [];
  const weekLoad = new Map<string, number>();
  const seen = new Set<string>();
  const add = (ms: Milestone, title: unknown, due: string, hours: unknown) => {
    if (!title || due < start || due > deadline || due > lastConcrete || tasks.length >= 160) return;
    const h = clamp(Number(hours) || 1, 0.25, 4);
    const wk = weekStart(due);
    const key = `${due}|${title}`;
    if ((weekLoad.get(wk) || 0) + h > cap || seen.has(key)) return;
    weekLoad.set(wk, (weekLoad.get(wk) || 0) + h);
    seen.add(key);
    tasks.push({ id: uid('t_'), goalId, milestoneId: ms.id, title: String(title).slice(0, 80), due, estimateHours: h, status: 'todo' });
  };

  const raw = llm.milestones.slice(0, 6);
  let cursor = start;
  raw.forEach((m, i) => {
    const last = i === raw.length - 1;
    const end = last ? deadline : clampDate(m.end, deadline);
    const ms: Milestone = { id: uid('m_'), title: String(m.title || '阶段').slice(0, 40), level: 'phase', start: cursor, end: end < cursor ? cursor : end };
    const template = (t: LLMWeekly) => ({
      title: String(t.title).slice(0,80), estimateHours: clamp(Number(t.estimateHours)||1,0.25,4),
    });
    ms.weekly = (Array.isArray(m.weekly) ? m.weekly : []).slice(0,5).filter(t=>t?.title)
      .map(t=>({...template(t),weekday:clamp(Math.round(Number(t.weekday)||3),1,7)}));
    ms.oneOff = (Array.isArray(m.oneOff) ? m.oneOff : []).slice(0,3).filter(t=>t?.title && isDate(t.due))
      .map(t=>({...template({...t,weekday:1}),due:clampDate(t.due,ms.start)}));
    milestones.push(ms);
    cursor = ms.end < deadline ? addDays(ms.end, 1) : deadline;
    // 一次性任务优先占用当周时长
    for (const t of Array.isArray(m.oneOff) ? m.oneOff.slice(0, 3) : []) {
      if (isDate(t?.due)) add(ms, t.title, t.due < ms.start ? ms.start : t.due > ms.end ? ms.end : t.due, t.estimateHours);
    }
    const weekly = (Array.isArray(m.weekly) ? m.weekly : []).slice(0, 5);
    for (let ws = weekStart(ms.start); ws <= ms.end; ws = addDays(ws, 7)) {
      for (const t of weekly) {
        const due = addDays(ws, clamp(Math.round(Number(t?.weekday) || 3), 1, 7) - 1);
        if (due >= ms.start && due <= ms.end) add(ms, t?.title, due, t?.estimateHours);
      }
    }
  });
  if (!milestones.length) return null;

  // 有任务的周要覆盖到计划期内的大部分周，否则说明模型输出不可用
  const totalWeeks = Math.min(CONCRETE_WEEKS, Math.ceil((diffDays(deadline, weekStart(start)) + 1) / 7));
  if (tasks.length < 3 || weekLoad.size < Math.max(1, Math.floor(totalWeeks * 0.7))) return null;
  return {
    feasibility: {
      score: clamp(Math.round(Number(f.score) || 60), 0, 100),
      verdict: String(f.verdict || '').slice(0, 60) || '可以开始，按实际进度再调整',
      strengths: strList(f.strengths, 4),
      gaps: strList(f.gaps, 4),
      risks: strList(f.risks, 4),
    },
    keywords: strList(llm.keywords, 12, 8),
    milestones,
    tasks: tasks.sort((a, b) => a.due.localeCompare(b.due)),
  };
}

/** 根据已完成任务和时间计算进度 */
export function goalProgress(g: Goal, at = today()) {
  const tasks = g.tasks.filter((t) => !t.rescheduled);
  const total = tasks.length;
  const done = tasks.filter((t) => t.status === 'done').length;
  const dueSoFar = tasks.filter((t) => t.due <= at).length;
  const doneOfDue = tasks.filter((t) => t.due <= at && t.status === 'done').length;
  return {
    total,
    done,
    rate: total ? done / total : 0,
    expected: total ? dueSoFar / total : 0,
    /** 还没有到期任务时为 null，而不是“全部准时” */
    onTimeRate: dueSoFar ? doneOfDue / dueSoFar : null,
  };
}

// ---------------- 个性化目标推荐 ----------------

export interface GoalSuggestion {
  title: string;
  /** 为什么推荐给这个用户（一句话，引用他的信息） */
  reason: string;
  weeks: number;
  deadlineType: 'fixed' | 'flexible';
}

const GENERIC_WORDS = new Set(['完成', '学习', '练习', '计划', '训练', '复盘', '阅读', '读', '写']);

/** 和已有目标是否重复：标题有两组以上相同的词，或命中已有目标的专属关键词（如“雅思”） */
function duplicates(title: string, goals: Goal[]) {
  return goals.some((g) => overlap(g.title, title) >= 2 || (g.keywords || []).some((k) => k.length >= 2 && !GENERIC_WORDS.has(k) && title.includes(k)));
}

/** 根据个人信息、长期记忆、复盘里的困扰和已有目标，推荐 4 个目标；已有目标不重复推荐 */
export async function suggestGoals(): Promise<GoalSuggestion[]> {
  const s = db();
  const p = s.profile;
  const active = s.goals.filter((g) => g.status === 'active');
  const recent = p.permissions.useJournal ? s.journals.slice(0, 7).map((j) => j.summary) : [];

  const fallback = ruleSuggestions();
  const llm = await chatJSON<{ suggestions: GoalSuggestion[] }>(
    `你是一位务实的个人成长教练。根据用户的个人信息、长期记忆、最近的复盘和已有目标，推荐 4 个适合他接下来设定的个人目标。
要求：
- 目标要具体、可衡量、和用户的职业、看重的事、困扰直接相关，覆盖不同方向（例如职业能力、健康、财务、兴趣），不要和已有目标重复。
- 考虑他每周可投入的时间，目标规模要现实。
- title 20 字以内，像用户自己会写的一句话，例如“12 周后的雅思考到 7 分”“8 周内每周跑步 3 次”。
- reason 一句话说明为什么推荐给他，必须引用他的具体信息（职业、看重的事、记忆或复盘里提到的内容），20 字以内。
- weeks 是建议的周期（4-52 的整数）；deadlineType：有考试、比赛等固定日期的为 fixed，否则为 flexible。
输出 {"suggestions":[{"title":"","reason":"","weeks":12,"deadlineType":"flexible"}]}`,
    `${userContext()}\n${recent.length ? `最近复盘：${recent.join(' / ')}` : ''}\n已有目标：${active.map((g) => g.title).join('；') || '无'}`,
  );
  const items = (llm?.suggestions || [])
    .filter((x) => x && typeof x.title === 'string' && x.title.trim())
    .map((x) => ({
      title: x.title.trim().slice(0, 30),
      reason: String(x.reason || '').trim().slice(0, 40),
      weeks: clamp(Math.round(Number(x.weeks) || 12), 2, 104),
      deadlineType: x.deadlineType === 'fixed' ? ('fixed' as const) : ('flexible' as const),
    }))
    .filter((x) => !duplicates(x.title, active))
    .slice(0, 4);
  return items.length >= 2 ? items : fallback;
}

/** 没有大模型时，按看重的事、职业、记忆里的关键词推荐 */
export function ruleSuggestions(): GoalSuggestion[] {
  const s = db();
  const p = s.profile.permissions.useFinance ? s.profile : { ...s.profile, annualIncome: null, monthlyExpense: null };
  const text = [p.occupation, ...p.priorities, ...p.skills, ...s.memory.filter((m) => m.aiUsable && (p.permissions.useJournal || m.source !== 'journal')).map((m) => m.content)].join(' ');
  const out: GoalSuggestion[] = [];
  const active = s.goals.filter((g) => g.status === 'active');
  const add = (x: GoalSuggestion) => {
    if (!duplicates(x.title, active) && !out.some((o) => overlap(o.title, x.title) >= 2)) out.push(x);
  };
  const lateNights = s.journals.filter((j) => p.permissions.useJournal && j.sleep?.late && diffDays(today(), j.date) < 28).length;
  if (/出国|留学|读研|英语|雅思|托福/.test(text)) add({ title: '6 个月后雅思考到 7 分', reason: '你提到看重出国读研的机会', weeks: 26, deadlineType: 'fixed' });
  if (/健康|运动|跑步|身体|减脂/.test(text)) add({ title: '8 周内养成每周跑步 3 次', reason: p.priorities.find((x) => /健康|身体/.test(x)) ? `你把“${p.priorities.find((x) => /健康|身体/.test(x))}”放在看重的事里` : '你提到运动能缓解压力', weeks: 8, deadlineType: 'flexible' });
  if (/经济|存钱|财务|首付|安全感/.test(text) || p.annualIncome != null) {
    const save = p.annualIncome != null && p.monthlyExpense != null ? Math.max(1, Math.round((p.annualIncome / 12 - p.monthlyExpense) * 6)) : 5;
    add({ title: `半年内存下 ${save} 万`, reason: p.annualIncome != null ? '按你的收入和开销估算，存得下来' : '你看重经济上的安全感', weeks: 26, deadlineType: 'flexible' });
  }
  if (/产品/.test(p.occupation)) add({ title: '3 个月内完成一份产品作品集', reason: `你是${p.occupation}，作品集能沉淀经验`, weeks: 12, deadlineType: 'flexible' });
  else if (/工程|开发|程序|技术/.test(p.occupation)) add({ title: '3 个月内做完一个开源小项目', reason: `你是${p.occupation}，可以积累代表作`, weeks: 12, deadlineType: 'flexible' });
  else if (/设计/.test(p.occupation)) add({ title: '3 个月内更新个人作品集', reason: `你是${p.occupation}，作品集最能体现能力`, weeks: 12, deadlineType: 'flexible' });
  else if (p.occupation) add({ title: `3 个月内考一个和${p.occupation.slice(0, 6)}相关的证书`, reason: `和你的职业“${p.occupation}”直接相关`, weeks: 12, deadlineType: 'fixed' });
  if (lateNights >= 3) add({ title: '4 周内把入睡时间提前到 23:30', reason: `最近四周有 ${lateNights} 天晚睡`, weeks: 4, deadlineType: 'flexible' });
  add({ title: `3 个月读完 ${Math.max(3, Math.round(p.weeklyHours / 2))} 本专业书`, reason: `按你每周 ${p.weeklyHours} 小时的时间估算`, weeks: 12, deadlineType: 'flexible' });
  add({ title: '8 周内每周运动 2 次', reason: '工作忙的人最容易先丢掉的就是运动', weeks: 8, deadlineType: 'flexible' });
  return out.slice(0, 4);
}

// 初次生成覆盖 16 周。之后按周补齐未来四周，记录已排过的边界，避免重新排入手动移出的任务。
export function rollPlans(at = today()) {
  let changed = false;
  for (const g of db().goals) {
    if (g.status !== 'active' || g.deadline < at || !g.milestones.length) continue;
    const initial = addDays(weekStart(g.createdAt.slice(0,10)), CONCRETE_WEEKS*7-1);
    const through = g.plannedThrough ?? initial;
    const horizon = addDays(weekStart(at),27);
    const end = horizon < g.deadline ? horizon : g.deadline;
    if (through >= end) continue;
    const start = through < at ? at : addDays(through,1);
    const template = TEMPLATES.find(t=>t.match.test(g.title+g.why)) || GENERIC;
    for (let ws = weekStart(start); ws <= end; ws = addDays(ws,7)) {
      const week = g.tasks.filter(t=>weekStart(t.due)===ws);
      let budget = g.weeklyHours - week.reduce((n,t)=>n+(t.rescheduled ? 0 : t.estimateHours),0);
      const add = (m: Milestone, due: string, title: string, hours: number) => {
        const profile = db().profile;
        if (profile.availableDays || profile.awayUntil) {
          const day = openDay(profile,due,start > m.start ? start : m.start,end < m.end ? end : m.end);
          if (!day) return;
          due = day;
        }
        if (budget < 0.25 || due < start || due > end || due < m.start || due > m.end ||
            week.some(t=>t.due===due && t.title===title)) return;
        const estimateHours = Math.min(hours,budget);
        const task: Task = {id:uid('t_'),goalId:g.id,milestoneId:m.id,title,due,estimateHours,status:'todo'};
        g.tasks.push(task);
        week.push(task);
        budget -= estimateHours;
      };
      for (const m of g.milestones) {
        for (const t of m.oneOff ?? []) if (weekStart(t.due)===ws) add(m,t.due,t.title,t.estimateHours);
      }
      for (const m of g.milestones) {
        for (const t of m.weekly ?? []) add(m,addDays(ws,t.weekday-1),t.title,t.estimateHours);
      }
      if (week.length) continue;
      // 老计划没有保存模型的周模板，沿用阶段匹配的任务或阶段检查点。
      const due = [addDays(ws,2),start].sort().at(-1)!;
      const day = due > end ? end : due;
      const m = g.milestones.find(m=>day>=m.start && day<=m.end);
      if (!m) continue;
      const tasks = template.phases.find(p=>p.title===m.title)?.tasks;
      const n = Math.floor(diffDays(day,m.start)/7);
      add(m,day,tasks?.[n % tasks.length] ?? '推进「'+m.title+'」并记录本周成果',2);
    }
    g.tasks.sort((a,b)=>a.due.localeCompare(b.due));
    g.plannedThrough = end;
    changed = true;
  }
  return changed;
}
