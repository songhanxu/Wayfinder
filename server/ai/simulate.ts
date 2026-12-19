// 人生模拟器：用蒙特卡洛方法模拟不同选择在多种假设下的可能结果范围。
// 输出的是“可能区间”而不是预测，所有假设都会展示给用户并允许调整。

import type { CareerSimInput, HousingSimInput, SimInput, SimResult, SimSeries } from '../../src/lib/types.ts';
import { chatJSON } from '../llm.ts';
import { db, userContext } from '../db.ts';

const RUNS = 800;
const TAX = 0.22;

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(r: () => number) {
  const u = Math.max(r(), 1e-9);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

function quantile(sorted: number[], q: number) {
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i);
  return sorted[lo] + (sorted[Math.ceil(i)] - sorted[lo]) * (i - lo);
}

function bands(paths: number[][], years: number) {
  const p10: number[] = [], p50: number[] = [], p90: number[] = [];
  for (let y = 0; y <= years; y++) {
    const col = paths.map((p) => p[y]).sort((a, b) => a - b);
    p10.push(Math.round(quantile(col, 0.1)));
    p50.push(Math.round(quantile(col, 0.5)));
    p90.push(Math.round(quantile(col, 0.9)));
  }
  return { p10, p50, p90 };
}

const wan = (n: number) => `${Math.round(n)} 万`;

function simCareer(input: CareerSimInput): SimResult {
  const r = rng(42);
  const series: SimSeries[] = [];
  const stats: { income: number; layoff: number; endP50: number }[] = [];
  for (const opt of input.options) {
    const paths: number[][] = [];
    let incomeSum = 0;
    let layoffRuns = 0;
    for (let k = 0; k < RUNS; k++) {
      let worth = input.assets;
      let salary = opt.salary;
      let gross = 0;
      let hit = false;
      const path = [worth];
      for (let y = 1; y <= input.years; y++) {
        let income = 0;
        if (y <= opt.delayYears) {
          worth -= opt.upfrontCost / Math.max(1, opt.delayYears);
        } else {
          income = salary;
          if (r() < opt.riskPerYear / 100) {
            income *= 0.5;
            hit = true;
          }
          salary *= 1 + (opt.growth + opt.volatility * normal(r)) / 100;
          salary = Math.max(salary, opt.salary * 0.6);
        }
        gross += income;
        const ret = (input.investReturn + 10 * normal(r)) / 100;
        worth = worth * (1 + ret) + income * (1 - TAX) - input.monthlyExpense * 12;
        path.push(worth);
      }
      if (hit) layoffRuns++;
      incomeSum += gross;
      paths.push(path);
    }
    const b = bands(paths, input.years);
    const income = incomeSum / RUNS;
    stats.push({ income, layoff: layoffRuns / RUNS, endP50: b.p50[input.years] });
    series.push({
      name: opt.name,
      ...b,
      metrics: [
        { label: `${input.years} 年累计税前收入`, value: wan(income) },
        { label: `${input.years} 年后净资产（中位）`, value: wan(b.p50[input.years]) },
        { label: '净资产可能区间', value: `${wan(b.p10[input.years])} – ${wan(b.p90[input.years])}` },
        { label: '经历岗位变动的概率', value: `${Math.round((layoffRuns / RUNS) * 100)}%` },
        { label: '每年工作时长', value: `约 ${Math.round(opt.hoursPerWeek * 48)} 小时` },
      ],
    });
  }

  const opts = input.options;
  const rank = (vals: number[], higherBetter = true) => {
    const max = Math.max(...vals), min = Math.min(...vals);
    return vals.map((v) => (max === min ? 3 : Math.round(1 + (4 * (higherBetter ? v - min : max - v)) / (max - min))));
  };
  const dimensions = [
    { label: '收入增长', values: opts.map((o, i) => ({ text: `年均 +${o.growth}%`, score: rank(opts.map((x) => x.growth))[i] })) },
    { label: `${input.years} 年累计收入`, values: stats.map((s, i) => ({ text: wan(s.income), score: rank(stats.map((x) => x.income))[i] })) },
    { label: '工作强度', values: opts.map((o, i) => ({ text: `每周 ${o.hoursPerWeek} 小时`, score: rank(opts.map((x) => x.hoursPerWeek), false)[i] })) },
    { label: '职业成长', values: opts.map((o) => ({ text: ['', '较慢', '一般', '稳定积累', '较快', '机会很多'][o.growthScore] || '一般', score: o.growthScore })) },
    { label: '个人时间', values: opts.map((o, i) => ({ text: `每周可支配约 ${Math.max(0, 112 - o.hoursPerWeek - 14)} 小时`, score: rank(opts.map((x) => x.hoursPerWeek), false)[i] })) },
    { label: '风险', values: stats.map((s, i) => ({ text: `${Math.round(s.layoff * 100)}% 概率经历变动`, score: rank(stats.map((x) => x.layoff), false)[i] })) },
  ];

  const best = stats.reduce((bi, s, i) => (s.endP50 > stats[bi].endP50 ? i : bi), 0);
  const commentary = [
    `在中位情景下，「${opts[best].name}」${input.years} 年后的净资产最高，约 ${wan(stats[best].endP50)}。`,
  ];
  if (opts.length >= 2) {
    const [a, b] = [0, 1];
    const diffIncome = stats[b].income - stats[a].income;
    const extraHours = (opts[b].hoursPerWeek - opts[a].hoursPerWeek) * 48 * input.years;
    if (diffIncome > 0 && extraHours > 0) {
      commentary.push(`「${opts[b].name}」多出的约 ${wan(diffIncome)} 收入，需要额外付出约 ${Math.round(extraHours)} 小时工作时间，折合每小时 ${Math.round((diffIncome * 10000) / extraHours)} 元。`);
    }
    const overlap = series[a].p90[input.years] > series[b].p10[input.years] && series[b].p90[input.years] > series[a].p10[input.years];
    if (overlap) commentary.push('两种选择的结果区间有明显重叠：运气和执行的影响可能比选择本身更大，非财务因素值得认真权衡。');
  }
  return {
    series,
    dimensions,
    assumptions: [`每种选择模拟 ${RUNS} 次`, `个税与社保按收入的 ${TAX * 100}% 估算`, `结余全部用于投资，年化收益 ${input.investReturn}%（波动 ±10%）`, '岗位变动当年收入按一半计算', `每月生活成本 ${input.monthlyExpense} 万，不随时间变化`],
    commentary,
  };
}

function simHousing(input: HousingSimInput): SimResult {
  const r = rng(7);
  const down = input.price * (input.downPaymentPct / 100);
  const loan = input.price - down;
  const mr = input.loanRate / 100 / 12;
  const n = input.loanYears * 12;
  const payment = mr ? (loan * mr) / (1 - Math.pow(1 + mr, -n)) : loan / n;
  const buyPaths: number[][] = [];
  const rentPaths: number[][] = [];
  let buyWins = 0;
  for (let k = 0; k < RUNS; k++) {
    let cashB = input.assets - down - input.price * 0.03;
    let cashR = input.assets;
    let house = input.price;
    let balance = loan;
    let rent = input.rent;
    const pb = [input.assets], pr = [input.assets];
    for (let y = 1; y <= input.years; y++) {
      const ret = (input.investReturn + 10 * normal(r)) / 100;
      house *= 1 + (input.appreciation + input.appreciationVol * normal(r)) / 100;
      for (let m = 0; m < 12 && balance > 0; m++) balance = balance * (1 + mr) - payment;
      balance = Math.max(0, balance);
      const yearlyPay = y <= input.loanYears ? payment * 12 : 0;
      cashB = cashB * (1 + ret) + input.monthlyIncome * 12 - yearlyPay - input.price * 0.002;
      cashR = cashR * (1 + ret) + input.monthlyIncome * 12 - rent * 12;
      rent *= 1 + input.rentGrowth / 100;
      pb.push(cashB + house - balance);
      pr.push(cashR);
    }
    if (pb[input.years] > pr[input.years]) buyWins++;
    buyPaths.push(pb);
    rentPaths.push(pr);
  }
  const b = bands(buyPaths, input.years);
  const rr = bands(rentPaths, input.years);
  const Y = input.years;
  const win = buyWins / RUNS;
  return {
    series: [
      {
        name: '买房',
        ...b,
        metrics: [
          { label: '首付 + 税费', value: wan(down + input.price * 0.03) },
          { label: '月供', value: `${(payment * 10000).toFixed(0)} 元` },
          { label: `${Y} 年后净资产（中位）`, value: wan(b.p50[Y]) },
          { label: '净资产可能区间', value: `${wan(b.p10[Y])} – ${wan(b.p90[Y])}` },
        ],
      },
      {
        name: '租房 + 投资',
        ...rr,
        metrics: [
          { label: '首年月租', value: `${(input.rent * 10000).toFixed(0)} 元` },
          { label: `${Y} 年后月租`, value: `${(input.rent * Math.pow(1 + input.rentGrowth / 100, Y) * 10000).toFixed(0)} 元` },
          { label: `${Y} 年后净资产（中位）`, value: wan(rr.p50[Y]) },
          { label: '净资产可能区间', value: `${wan(rr.p10[Y])} – ${wan(rr.p90[Y])}` },
        ],
      },
    ],
    assumptions: [
      `模拟 ${RUNS} 次，房价年涨幅 ${input.appreciation}%（波动 ±${input.appreciationVol}%）`,
      `投资年化收益 ${input.investReturn}%（波动 ±10%）`,
      '买房一次性税费按房价 3% 计，每年维护费按 0.2% 计',
      '两种方案的日常收入与开销相同，结余全部用于投资',
    ],
    commentary: [
      `在 ${RUNS} 种情景中，买房在 ${Y} 年后净资产更高的比例约为 ${Math.round(win * 100)}%。`,
      win > 0.65 ? '在当前假设下买房占优，但需要确认月供不超过收入的 40%，并保留 6 个月应急金。' : win < 0.35 ? '在当前假设下租房并坚持投资更占优，关键在于能否真正把省下的钱持续投资。' : '两者胜负接近，决定因素更可能是稳定感、通勤、落户、子女教育等非财务因素。',
      payment > input.monthlyIncome * 0.6 ? `注意：月供约占你月结余的 ${Math.round((payment / input.monthlyIncome) * 100)}%，现金流压力较大。` : `月供约占你月结余的 ${Math.round((payment / input.monthlyIncome) * 100)}%。`,
    ],
  };
}

export async function simulate(input: SimInput): Promise<SimResult> {
  const result = input.kind === 'career' ? simCareer(input) : simHousing(input);
  if (!db().profile.permissions.useFinance) return result;
  const llm = await chatJSON<{ commentary: string[] }>(
    '你是理性的人生决策顾问。基于模拟结果，结合用户背景，给出 3-4 条决策参考（不要替用户做决定，要指出关键假设和非财务因素，提醒结果是可能范围而非预测）。输出 {"commentary":[]}',
    `${userContext()}\n输入：${JSON.stringify(input)}\n结果摘要：${JSON.stringify(result.series.map((s) => ({ name: s.name, metrics: s.metrics })))}\n规则结论：${result.commentary.join(' ')}`,
  );
  if (llm?.commentary?.length) result.commentary = [...result.commentary.slice(0, 1), ...llm.commentary];
  return result;
}
