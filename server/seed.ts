// 演示数据：一位边上班边备考雅思的产品经理。考试日期固定，最近两周因为工作压力，复习几乎中断。
// 所有日期相对“今天”生成，保证任何时候载入都能完整演示主动反馈闭环。

import type { AppState, Goal, Habit, JournalEntry, Milestone, Task, CoachSession } from '../src/lib/types.ts';
import { addDays, today, weekStart } from '../src/lib/date.ts';
import { emptyState, now, stamp, uid } from './db.ts';

const T0 = () => addDays(weekStart(today()), -42);

function examGoal(): Goal {
  const start = T0();
  const id = 'g_demo_ielts';
  const phases: [string, number, string[]][] = [
    ['摸底与计划', 2, ['完成一套剑桥雅思真题摸底，记录各科分数', '整理听说读写薄弱项清单', '背诵核心词汇 200 个']],
    ['基础与专项', 5, ['精听 1 篇剑桥听力并整理错题', '限时完成 1 篇阅读真题', '写作 Task 2 一篇并对照范文修改', '口语 Part 2 话题练习 3 个']],
    ['模考冲刺', 3, ['完成 1 套限时全真模考', '口语模拟一次并录音复盘', '大作文 1 篇并请老师批改']],
    ['考前调整', 2, ['错题本复盘', '把作息调整到考试时间段', '考前轻量练习：听力 + 口语各 1 次']],
  ];
  const milestones: Milestone[] = [];
  const tasks: Task[] = [];
  let w = 0;
  // 每周完成情况：前三周很好，第 4 周开始工作压力变大
  const doneByWeek = [3, 3, 3, 2, 1, 0];
  for (const [title, weeks, list] of phases) {
    const m: Milestone = { id: uid('m_'), title, level: 'phase', start: addDays(start, w * 7), end: addDays(start, (w + weeks) * 7 - 1) };
    milestones.push(m);
    for (let i = 0; i < weeks; i++, w++) {
      for (let k = 0; k < 3; k++) {
        const due = addDays(start, w * 7 + 1 + k * 2);
        const past = w < doneByWeek.length;
        const done = past && k < doneByWeek[w];
        tasks.push({
          id: uid('t_'),
          goalId: id,
          milestoneId: m.id,
          title: list[(i * 3 + k) % list.length],
          due,
          estimateHours: k === 2 ? 3 : 2,
          status: done ? 'done' : past && w >= 4 && k === 2 ? 'skipped' : 'todo',
          doneAt: done ? due : undefined,
        });
      }
    }
  }
  return {
    id,
    title: '12 周后的雅思考试拿到 7 分（单项不低于 6.5）',
    why: '明年想申请海外的在职硕士，7 分是门槛',
    horizon: 'short',
    deadline: addDays(start, w * 7 - 1),
    deadlineType: 'fixed',
    createdAt: stamp(start),
    status: 'active',
    weeklyHours: 7,
    feasibility: {
      score: 66,
      verdict: '有挑战，关键在于工作忙的时候能不能保住最低练习量',
      strengths: ['大学英语基础不错，摸底总分 6.0，阅读已经接近 7', '每周可投入约 7 小时，共约 84 小时', '考试日期已确定，倒排计划很清楚'],
      gaps: ['口语只有 5.5，是最可能拖累总分的单项', '写作缺少系统练习，需要有人批改反馈'],
      risks: ['第四季度是业务旺季，加班会挤占复习时间', '考试日期不能改：落后时只能缩小范围，越早发现越主动'],
    },
    milestones,
    tasks,
    adjustments: [],
    keywords: ['雅思', '听力', '精听', '阅读', '写作', '作文', '口语', '单词', '词汇', '真题', '模考', '错题'],
  };
}

function savingGoal(): Goal {
  const start = T0();
  const id = 'g_demo_saving';
  const ms: Milestone[] = [
    { id: uid('m_'), title: '前半年：理清收支，每月稳定存下 1 万', level: 'phase', start, end: addDays(start, 181) },
    { id: uid('m_'), title: '第一年末：累计存到 15 万', level: 'phase', start: addDays(start, 182), end: addDays(start, 364) },
    { id: uid('m_'), title: '第二年末：存够 30 万首付启动金', level: 'year', start: addDays(start, 365), end: addDays(start, 729) },
  ];
  return {
    id,
    title: '两年内存下 30 万首付启动金',
    why: '想在 30 岁前在工作的城市有一个自己的家',
    horizon: 'long',
    deadline: addDays(start, 729),
    deadlineType: 'flexible',
    createdAt: stamp(start),
    status: 'active',
    weeklyHours: 1,
    feasibility: {
      score: 62,
      verdict: '有挑战，需要把储蓄变成自动化的习惯',
      strengths: ['年收入 35 万，扣除开销后每月有 1.3 万左右结余', '已有 12 万存款可以作为起点'],
      gaps: ['目前没有记账习惯，不清楚钱具体花在哪里', '每月需要稳定存下约 7500 元，比现在多存一倍'],
      risks: ['房价和利率变化会影响首付目标', '考雅思和申请学校本身也要花钱，需要预留出来'],
    },
    milestones: ms,
    tasks: [
      { id: uid('t_'), goalId: id, milestoneId: ms[0].id, title: '整理本月收支，找出 3 项可以削减的开销', due: addDays(today(), 3), estimateHours: 1, status: 'todo' },
      { id: uid('t_'), goalId: id, milestoneId: ms[0].id, title: '设置发薪日自动转存 7500 元', due: addDays(today(), 12), estimateHours: 0.5, status: 'todo' },
      { id: uid('t_'), goalId: id, milestoneId: ms[0].id, title: '整理上月收支，列出固定开销清单', due: addDays(today(), -24), estimateHours: 1, status: 'done', doneAt: addDays(today(), -24) },
    ],
    adjustments: [],
    keywords: ['存', '记账', '开销', '预算', '转存', '首付', '理财'],
  };
}

type Day = [offset: number, text: string, mood: number, stress: number, sources: string[], bed: string | null, events: string[]];

const DAYS: Day[] = [
  [-27, '今天状态不错，下班后精听了一篇剑桥听力，错题比上周少了。十一点就睡了。', 4, 2, [], '23:00', ['精听一篇剑桥听力，错题减少']],
  [-25, '工作正常，晚上背了 100 个单词，又整理了几段口语素材。', 4, 2, [], '23:15', ['背单词、整理口语素材']],
  [-23, '周末在图书馆泡了一下午，限时做完一整套阅读真题，错了 6 道，有点累但很有成就感。', 5, 1, [], '22:50', ['完成一套阅读真题']],
  [-21, '写了一篇大作文，对照范文发现论证太弱。整体还行。', 3, 2, ['学习'], '23:20', ['完成一篇大作文']],
  [-19, '今天的需求评审很顺利，被领导表扬了。晚上练了三个口语话题。', 5, 2, [], '23:00', ['需求评审顺利，被领导表扬', '练了三个口语话题']],
  [-17, '版本开始赶进度了，加班到九点，回家有点累，只背了二十个单词。', 3, 3, ['工作'], '23:40', ['加班到九点']],
  [-15, '开会讨论了双十一的活动方案，压力有点大。晚上没复习，十二点多才睡。', 3, 4, ['工作'], '00:20', ['讨论双十一活动方案']],
  [-13, '周末休息了一天，和朋友吃饭，心情放松了不少。', 4, 2, [], '23:10', ['和朋友聚餐']],
  [-12, '今天活动上线出了问题，数据对不上，被催着排查到很晚，焦虑。复习完全没时间。一点多才睡。', 2, 5, ['工作'], '01:20', ['活动上线出问题，排查到深夜']],
  [-10, '加班，需求又改了，烦。回家刷手机到一点才睡，没心情学习。', 2, 4, ['工作'], '01:00', ['需求变更，加班']],
  [-9, '和研发吵了一架，觉得自己被背锅了。晚上睡不着，凌晨一点半才睡。', 1, 5, ['工作', '人际'], '01:30', ['和研发发生争执']],
  [-7, '周末补了觉，下午勉强做了一篇阅读，正确率掉得厉害，有点慌。', 3, 3, ['学习'], '23:30', ['阅读正确率下降']],
  [-5, '今天工作压力很大，周五要交方案，晚上又加班。没复习。十二点半睡的。', 2, 5, ['工作'], '00:30', ['为周五的方案加班']],
  [-4, '下午开会的时候和同事发生了一点分歧，晚上也没心情学习，刷了会儿视频，快一点才睡。', 2, 4, ['工作', '人际'], '00:50', ['会上和同事发生分歧']],
  [-3, '方案终于交了，松了口气。晚上早点休息，十一点就睡了。', 4, 2, [], '23:00', ['方案提交']],
  [-2, '今天正常下班，但有点提不起劲，口语已经两周没练了，离考试越来越近。', 3, 3, ['学习'], '23:40', ['口语练习中断两周']],
  [-1, '又被拉去开了三个会，好累。晚上什么都没做，十二点四十才睡。', 2, 4, ['工作'], '00:40', ['连续开了三个会']],
];

function journals(): JournalEntry[] {
  return DAYS.map(([off, text, mood, stress, sources, bed, events]) => {
    const date = addDays(today(), off);
    const late = !!bed && (bed.startsWith('00') || bed.startsWith('01') || bed >= '23:30');
    return {
      id: uid('j_'),
      date,
      messages: [
        { role: 'assistant', content: '今天过得怎么样？' },
        { role: 'user', content: text },
      ],
      summary: text.length > 36 ? text.slice(0, 36) + '…' : text,
      events,
      mood,
      moodLabel: ['', '很低落', '有点低落', '平静', '不错', '很好'][mood],
      stress,
      stressSources: sources,
      sleep: bed ? { bedtime: bed, late } : undefined,
      taskUpdates: [],
      memoryCandidates: [],
      tags: [...sources, ...(late ? ['晚睡'] : [])],
    };
  });
}

function habits(): Habit[] {
  const wake: Habit = {
    id: 'h_demo_wake',
    title: '早上 7:00 起床',
    cue: '闹钟响后立刻拉开窗帘',
    target: '07:00 前起床',
    createdAt: addDays(today(), -20),
    logs: [],
    redesigns: [],
  };
  const wakeTimes = ['06:55', '07:00', '07:10', '06:58', '07:05', '07:50', '08:10', '07:40', '07:35', '08:05'];
  wakeTimes.forEach((v, i) => {
    const date = addDays(today(), -10 + i);
    wake.logs.push({ date, done: v <= '07:05', value: v });
  });
  const listen: Habit = {
    id: 'h_demo_listen',
    title: '通勤路上听 15 分钟英语',
    cue: '上地铁坐稳之后',
    target: '15 分钟',
    goalId: 'g_demo_ielts',
    createdAt: addDays(today(), -20),
    logs: Array.from({ length: 10 }, (_, i) => ({ date: addDays(today(), -10 + i), done: [1, 1, 1, 0, 1, 1, 0, 1, 1, 0][i] === 1 })),
    redesigns: [],
  };
  return [wake, listen];
}

/**
 * 让示例数据体现“复盘 → 成长”的联动：
 * - 没做的任务带上当天复盘里说的原因
 * - 起床习惯跟着前一晚的入睡时间走，部分打卡来自复盘
 */
function linkDemo(s: AppState) {
  const byDate = new Map(s.journals.map((j) => [j.date, j]));
  const g = s.goals[0];
  for (const t of g.tasks) {
    const j = byDate.get(t.due) || byDate.get(addDays(t.due, -1)) || byDate.get(addDays(t.due, 1));
    if (t.status === 'done' && j && byDate.get(t.due)) t.evidence = j.id;
    if (t.status === 'done' || t.due >= today()) continue;
    const text = j?.messages.find((m) => m.role === 'user')?.content || '';
    t.reason = /不想|没心情|提不起劲/.test(text) ? 'unwilling' : /加班|忙|开会|deadline|方案|排查|上线/.test(text) ? 'no_time' : 'other';
    t.reasonNote = j ? (j.events[0] || j.summary) : undefined;
    if (j) t.evidence = j.id;
  }
  const wake = s.habits.find((h) => h.id === 'h_demo_wake')!;
  wake.logs = [];
  for (let i = 1; i <= 21; i++) {
    const date = addDays(today(), -i);
    const prev = byDate.get(addDays(date, -1));
    if (!prev?.sleep?.bedtime) continue;
    const late = prev.sleep.late;
    const value = late ? ['07:40', '08:05', '07:50', '07:35'][i % 4] : ['06:55', '07:00', '06:58'][i % 3];
    const j = byDate.get(date);
    wake.logs.push({ date, done: !late, value, ...(j ? { source: 'journal' as const, journalId: j.id } : { source: 'manual' as const }) });
  }
  wake.logs.sort((a, b) => a.date.localeCompare(b.date));
}

function coach(): CoachSession[] {
  const mk = (daysAgo: number, s: [number, number, number, number], strengths: string[], improvements: string[], reply: string): CoachSession => ({
    id: uid('c_'),
    scenarioId: 'delay-report',
    title: '向领导解释项目延期',
    messages: [{ role: 'user', content: reply }],
    evaluation: {
      scores: { structure: s[0], completeness: s[1], specificity: s[2], empathy: s[3] },
      overall: Math.round(((s[0] + s[1] + s[2] + s[3]) / 4) * 10) / 10,
      strengths,
      improvements,
    },
    createdAt: stamp(addDays(today(), -daysAgo), '21:00'),
  });
  return [
    mk(26, [4, 4, 3, 6], ['语气诚恳'], ['先铺垫了很久才说延期，建议先讲结论', '没有说明对业务方的影响和新的上线时间'], '领导，是这样的，最近接口那边一直有些问题，我们也在努力推进……'),
    mk(12, [7, 6, 5, 7], ['开口先说了延期结论', '说明了原因和新时间'], ['还可以补充对下游的影响', '主动提出需要的协调支持'], '领导，会员活动需要延期一周，下周五上线。原因是支付渠道联调发现优惠券金额对不上。'),
  ];
}

export function demoState(): AppState {
  const s = emptyState();
  s.meta.demo = true;
  s.profile = {
    name: '小周',
    age: 28,
    occupation: '互联网产品经理',
    education: '本科 · 市场营销',
    yearsExp: 5,
    skills: ['需求分析', '数据分析', '项目管理', '用户研究'],
    weeklyHours: 7,
    annualIncome: 35,
    assets: 12,
    monthlyExpense: 1.1,
    riskPreference: 'medium',
    priorities: ['出国读研的机会', '身体健康', '有自己的时间'],
    permissions: { useJournal: true, useFinance: true, proactive: true },
  };
  s.goals = [examGoal(), savingGoal()];
  s.journals = journals().reverse();
  s.habits = habits();
  linkDemo(s);
  s.coach = coach();
  const t = now();
  s.memory = [
    { id: uid('mem_'), category: 'fact', content: '在一家互联网公司做产品经理，负责会员增长', source: 'user', createdAt: t, aiUsable: true },
    { id: uid('mem_'), category: 'preference', content: '晚上 9 点到 11 点学习效率最高', source: 'journal', createdAt: t, aiUsable: true },
    { id: uid('mem_'), category: 'concern', content: '口语一直是短板，担心拖累总分', source: 'journal', createdAt: t, aiUsable: true },
    { id: uid('mem_'), category: 'preference', content: '跑步能明显缓解压力', source: 'journal', createdAt: t, aiUsable: true },
    { id: uid('mem_'), category: 'fact', content: '和父母住在不同城市，每月给家里转 3000 元', source: 'user', createdAt: t, aiUsable: false },
  ];
  return s;
}
