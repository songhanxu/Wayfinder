import assert from 'node:assert/strict';
// 冒烟测试：不启动 HTTP，直接走一遍核心闭环。运行：npm run smoke
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const sandbox = mkdtempSync(join(tmpdir(), 'lushu-smoke-'));
process.env.LUSHU_TEST = '1';
process.env.LLM_API_KEY = '';
process.env.DATA_FILE = join(sandbox, 'source.json');
process.env.DB_FILE = join(sandbox, 'smoke.db');
process.on('exit', () => rmSync(sandbox, { recursive: true, force: true }));
const { replace, db, enterDemo, exitDemo, isDemo } = await import('../server/db.ts');
const { demoState } = await import('../server/seed.ts');
const { scan, diagnose, resolveAdjustment, makeReport, redesignHabit, applyRedesign } = await import('../server/ai/agent.ts');
const { extractJournal, companionReply } = await import('../server/ai/journal.ts');
const { planGoal } = await import('../server/ai/goal.ts');
const { simulate } = await import('../server/ai/simulate.ts');
const { coachReply, evaluate } = await import('../server/ai/coach.ts');
const { addDays, today } = await import('../src/lib/date.ts');

replace({ ...demoState(), meta: { demo: false } });
console.log('== 主动扫描');
for (const i of scan()) console.log(`  [${i.severity}] ${i.title}\n     ${i.body}`);
const again = scan();
console.log('  再扫描一次，新增提醒：', again.length, '（应为 0）；当前待处理：', db().insights.filter((i) => i.status === 'new').length);

console.log('== 诊断与调整');
const adj = await diagnose('g_demo_ielts');
console.log('  原因:', adj.diagnosis.cause, adj.diagnosis.explanation);
console.log('  方案:', adj.proposal.summary, adj.proposal.changes);
const g = resolveAdjustment('g_demo_ielts', adj.id, true);
console.log('  新截止:', g.deadline, '（固定，应不变）每周', g.weeklyHours, 'h；删减', g.tasks.filter((t) => t.dropped).length, '项');
console.log('  调整后待处理提醒：', db().insights.filter((i) => i.status === 'new').map((i) => i.title));

console.log('== 日记提取');
const msgs = [
  { role: 'user' as const, content: '今天工作比较累，下午开会的时候和同事发生了一点分歧，晚上也没心情学习。' },
  { role: 'user' as const, content: '不过下班后还是精听了一篇剑桥听力，晚上一点多才睡。' },
];
const e = await extractJournal(msgs);
console.log('  ', e.summary, '| 情绪', e.mood, '压力', e.stress, e.stressSources, '| 睡眠', e.sleep, '| 任务', e.taskUpdates);

console.log('== 未配置模型时，复盘聊天报告服务不可用');
await assert.rejects(companionReply([{ role: 'user', content: '你好' }]), /LLM not configured/);

console.log('== 新目标');
const ng = await planGoal({ title: '半年内雅思考到 7 分', deadline: addDays(today(), 180), weeklyHours: 6 }, db().profile);
console.log('  ', ng.feasibility.score, ng.feasibility.verdict, ng.milestones.map((m) => m.title), ng.tasks.length, '个任务');

console.log('== 报告');
const r = await makeReport('g_demo_ielts');
console.log('  ', r.gap, r.obstacles);

console.log('== 习惯重设计');
const h = await redesignHabit('h_demo_wake');
console.log('  ', h.redesigns[0]);
const applied = applyRedesign('h_demo_wake');
console.log('  采用后：', applied.title, '|', applied.target, '|', applied.cue);

console.log('== 模拟');
const sim = await simulate({ kind: 'career', years: 5, assets: 45, monthlyExpense: 1.2, investReturn: 4, options: [
  { name: '保持现在的岗位', salary: 40, growth: 5, volatility: 3, hoursPerWeek: 45, riskPerYear: 3, delayYears: 0, upfrontCost: 0, growthScore: 3 },
  { name: '内部转岗做新业务', salary: 46, growth: 9, volatility: 6, hoursPerWeek: 52, riskPerYear: 5, delayYears: 0, upfrontCost: 0, growthScore: 4 },
] });
for (const s of sim.series) console.log('  ', s.name, s.metrics.map((m) => m.label + '=' + m.value).join(' / '));
console.log('  ', sim.commentary);
const hs = await simulate({ kind: 'housing', years: 10, assets: 120, price: 400, downPaymentPct: 30, loanRate: 3.2, loanYears: 30, appreciation: 1, appreciationVol: 5, rent: 0.6, rentGrowth: 2, investReturn: 4, monthlyIncome: 2 });
console.log('  ', hs.commentary);

console.log('== 教练');
console.log('  ', await coachReply('delay-report', [{ role: 'user', content: '领导，项目要延期一周' }]));
const c = await evaluate('delay-report', [{ role: 'user', content: '领导，项目需要延期一周到下周五上线。原因是支付接口联调发现字段不一致，影响下游对账。我已经和对方约好周二前修复，需要您帮忙协调测试资源。' }]);
console.log('  ', c.evaluation);

console.log('== 示例与用户数据分离');
const before = db().profile.name;
enterDemo(demoState());
console.log('  进入示例：', isDemo(), db().profile.name);
exitDemo();
console.log('  退出示例：', isDemo(), db().profile.name, '（应为', before, '）');
