// 真实大模型联调：逐项调用每个 AI 能力，记录耗时、是否用上了大模型（还是退回规则引擎）、输出是否合理。
// 运行：npm run llm-check（需要先在 .env 里配置 LLM_API_KEY）
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const sandbox = mkdtempSync(join(tmpdir(), 'lushu-llm-check-'));
process.env.DATA_FILE = join(sandbox,'source.json');
process.env.DB_FILE = join(sandbox,'mock.db');
process.on('exit', () => rmSync(sandbox,{recursive:true,force:true}));

const { llmInfo, chat } = await import('../server/llm.ts');
const { replace, db } = await import('../server/db.ts');
const { demoState } = await import('../server/seed.ts');
const { planGoal } = await import('../server/ai/goal.ts');
const { companionReply, extractJournal } = await import('../server/ai/journal.ts');
const { diagnose, makeReport, redesignHabit } = await import('../server/ai/agent.ts');
const { coachReply, evaluate } = await import('../server/ai/coach.ts');
const { simulate } = await import('../server/ai/simulate.ts');
const { addDays, today, weekStart } = await import('../src/lib/date.ts');

if (!llmInfo.enabled) {
  console.log('没有配置 LLM_API_KEY，请先在 .env 里填写。');
  process.exit(1);
}

// 捕获“退回规则引擎”的警告，用来判断每一项是否真的用上了大模型
let fallbacks: string[] = [];
const warn = console.warn;
console.warn = (...a: unknown[]) => { fallbacks.push(String(a.join(' '))); };

const rows: { name: string; ms: number; llm: string; note: string }[] = [];
async function step(name: string, fn: () => Promise<string>) {
  fallbacks = [];
  const t = Date.now();
  let note: string;
  try {
    note = await fn();
  } catch (e) {
    note = '出错：' + (e as Error).message;
  }
  const ms = Date.now() - t;
  const llm = fallbacks.length || note.startsWith('出错') ? '退回规则 ✗' : '大模型 ✓';
  rows.push({ name, ms, llm, note });
  console.log(`\n■ ${name}  ${(ms / 1000).toFixed(1)}s  ${llm}`);
  if (fallbacks.length) console.log('  原因：', fallbacks.join(' | ').slice(0, 300));
  console.log('  ' + note.replace(/\n/g, '\n  '));
}

console.log(`模型：${llmInfo.model}`);

await step('连通性', async () => (await chat([{ role: 'user', content: '只回复两个字：你好' }])).trim());
if (rows[0].note.startsWith('出错')) {
  console.log(`\n连不上 ${process.env.LLM_BASE_URL || '大模型接口'}：${rows[0].note.replace('出错：', '')}。请检查网络或代理后再试。`);
  process.exit(1);
}

replace({ ...demoState(), meta: { demo: false } });

await step('个性化目标推荐', async () => {
  const { suggestGoals } = await import('../server/ai/goal.ts');
  const xs = await suggestGoals();
  return xs.map((x) => `${x.title}（${x.weeks} 周，${x.deadlineType}）— ${x.reason}`).join('\n');
});

await step('目标拆解（固定考试日）', async () => {
  const deadline = addDays(today(), 84);
  const g = await planGoal({ title: '12 周后的雅思考到 7 分', deadline, deadlineType: 'fixed', weeklyHours: 6 }, db().profile);
  const perWeek = new Map<string, number>();
  for (const t of g.tasks) perWeek.set(weekStart(t.due), (perWeek.get(weekStart(t.due)) || 0) + t.estimateHours);
  const maxWeek = Math.max(...perWeek.values());
  const outOfRange = g.tasks.filter((t) => t.due < today() || t.due > deadline).length;
  return [
    `可行性 ${g.feasibility.score}：${g.feasibility.verdict}`,
    `阶段：${g.milestones.map((m) => `${m.title}(${m.start}~${m.end})`).join(' → ')}`,
    `任务 ${g.tasks.length} 项，覆盖 ${perWeek.size} 周，每周 ${Math.min(...perWeek.values())}–${maxWeek} 小时（目标 6，上限 7.5），超出日期范围 ${outOfRange} 项`,
    `第一周：${g.tasks.filter((t) => weekStart(t.due) === weekStart(today())).map((t) => `${t.due} ${t.title}(${t.estimateHours}h)`).join('；') || '无'}`,
    `第二周：${g.tasks.filter((t) => weekStart(t.due) === addDays(weekStart(today()), 7)).map((t) => `${t.due} ${t.title}(${t.estimateHours}h)`).join('；')}`,
    `关键词：${g.keywords.join('、')}`,
  ].join('\n');
});

const msgs = [
  { role: 'user' as const, content: '今天方案终于过了，下班后精听了一篇剑桥听力，错题比上次少，晚上十一点就睡了。' },
];
await step('复盘对话回复', async () => companionReply(msgs));

await step('日记提取 + 任务识别', async () => {
  const e = await extractJournal([...msgs, { role: 'assistant', content: '听起来今天挺顺利！最近工作忙吗？' }, { role: 'user', content: '最近工作确实太忙了，之前两周几乎没学。' }]);
  const titles = new Map(db().goals.flatMap((g) => g.tasks).map((t) => [t.id, t.title]));
  return [
    `概况：${e.summary}`,
    `心情 ${e.mood} 压力 ${e.stress} 来源 ${e.stressSources.join('、') || '无'} 作息 ${JSON.stringify(e.sleep)}`,
    `识别到的任务：${e.taskUpdates.map((u) => `${u.status} ${titles.get(u.taskId)}`).join('；') || '无'}`,
    `记忆候选：${e.memoryCandidates.join('；') || '无'}`,
  ].join('\n');
});

await step('复盘开场（成长 → 复盘）', async () => {
  const { reviewOpening } = await import('../server/ai/journal.ts');
  const o = reviewOpening();
  const reply = await companionReply([{ role: 'assistant', content: o.greeting }, { role: 'user', content: '今天又加班到十点，太累了。' }]);
  return [`开场：${o.greeting}`, `清单：任务 ${o.tasks.length} 项，习惯 ${o.habits.length} 个`, `用户说加班后，AI 回：${reply}`].join('\n');
});

await step('对话中建立习惯与目标（含追问缺失信息）', async () => {
  const { reviewOpening } = await import('../server/ai/journal.ts');
  const o = reviewOpening();
  const r1 = await companionReply([{ role: 'assistant', content: o.greeting }, { role: 'user', content: '帮我建一个每天吃早饭的习惯' }]);
  const r2 = await companionReply([{ role: 'assistant', content: o.greeting }, { role: 'user', content: '帮我定个考PMP的目标' }]);
  const r3 = await companionReply([
    { role: 'assistant', content: o.greeting },
    { role: 'user', content: '帮我定个考PMP的目标' },
    { role: 'assistant', content: r2 },
    { role: 'user', content: '3个月后考，每周投入5小时' },
  ]);
  return [
    `直接建习惯：${r1}`,
    `追问目标期限：${r2}`,
    `补充期限后建目标：${r3}`,
    `当前习惯：${db().habits.map((h) => h.title).join('、')}`,
    `当前目标：${db().goals.map((g) => g.title).join('、')}`,
  ].join('\n');
});

await step('没做的原因 + 习惯识别', async () => {
  const e = await extractJournal([
    { role: 'assistant', content: '今天计划了精听，做了吗？早起了吗？' },
    { role: 'user', content: '今天又加班到十点，没精听听力，太累了。早上 7 点 50 才起，昨晚一点多才睡。通勤路上听了英语。' },
  ]);
  const titles = new Map(db().goals.flatMap((g) => g.tasks).map((t) => [t.id, t.title]));
  const habits = new Map(db().habits.map((h) => [h.id, h.title]));
  return [
    `任务：${e.taskUpdates.map((u) => `${u.status} ${titles.get(u.taskId)}${u.reason ? `（原因 ${u.reason}）` : ''}`).join('；') || '无'}`,
    `习惯：${(e.habitUpdates || []).map((u) => `${habits.get(u.habitId)} ${u.done ? '做到' : '没做到'}${u.value ? ` ${u.value}` : ''}`).join('；') || '无'}`,
  ].join('\n');
});

await step('落后诊断与调整方案', async () => {
  const a = await diagnose('g_demo_ielts');
  return [`原因：${a.diagnosis.cause}`, `解释：${a.diagnosis.explanation}`, `方案：${a.proposal.summary}`, ...a.proposal.changes.map((c) => '· ' + c), `实际执行：每周 ${a.proposal.weeklyHours} 小时，截止日${a.proposal.deadline ? '改为 ' + a.proposal.deadline : '不变'}，删减 ${(a.proposal.dropTaskIds || []).length} 项`].join('\n');
});

await step('阶段总结', async () => {
  const r = await makeReport('g_demo_ielts');
  return [`差距：${r.gap}`, `成果：${r.achievements.join('；')}`, `障碍：${r.obstacles.join('；')}`, `建议：${r.suggestions.join('；')}`].join('\n');
});

await step('习惯重新设计', async () => {
  const h = await redesignHabit('h_demo_wake');
  const r = h.redesigns[0];
  return [`分析：${r.analysis.join('；')}`, `方案：${r.plan.join('；')}`, `新名称：${r.newTitle ?? '（不变）'}  新标准：${r.newTarget}  新触发：${r.newCue}`].join('\n');
});

await step('教练角色扮演', async () => coachReply('delay-report', [{ role: 'user', content: '领导，项目要延期一周' }]));

await step('教练评分', async () => {
  const c = await evaluate('delay-report', [{ role: 'user', content: '领导，会员活动需要延期一周，下周五上线。原因是支付渠道联调发现优惠券金额对不上，会影响活动当天下单。我已经和支付组约好周二前修复，需要您帮忙协调测试资源。' }]);
  return [`得分 ${c.evaluation.overall}：${JSON.stringify(c.evaluation.scores)}`, `参考说法：${c.evaluation.betterVersion || '无'}`].join('\n');
});

await step('人生模拟解读', async () => {
  const r = await simulate({ kind: 'housing', years: 10, assets: 150, price: 450, downPaymentPct: 30, loanRate: 3.1, loanYears: 30, appreciation: 1, appreciationVol: 5, rent: 0.6, rentGrowth: 2, investReturn: 4, monthlyIncome: 2 });
  return r.commentary.join('\n');
});

console.warn = warn;
console.log('\n==== 汇总 ====');
for (const r of rows) console.log(`${r.llm.padEnd(8)} ${(r.ms / 1000).toFixed(1).padStart(5)}s  ${r.name}`);
const failed = rows.filter((r) => r.llm.includes('✗') || r.note.startsWith('出错')).length;
console.log(`\n${rows.length - failed}/${rows.length} 项用上了大模型`);
