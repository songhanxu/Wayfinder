const L = require('../../utils/labels');
const C = require('../../utils/chart');
const app = getApp();

const TITLE = { career: '稳定岗位还是新业务', study: '读研还是工作', housing: '买房还是租房' };
const COMMON = [['years', '模拟年数'], ['assets', '现有资产（万）'], ['monthlyExpense', '每月生活成本（万）'], ['investReturn', '投资年化收益 %']];
const OPTION = [['salary', '起始年薪（万）'], ['growth', '年均涨薪 %'], ['hoursPerWeek', '每周工作小时'], ['riskPerYear', '每年岗位变动概率 %'], ['delayYears', '晚几年开始工作'], ['upfrontCost', '一次性花费（万）'], ['growthScore', '成长性 1-5']];
const HOUSING = [
  ['房子', [['price', '房价（万）'], ['downPaymentPct', '首付比例 %'], ['loanRate', '贷款利率 %'], ['loanYears', '贷款年限'], ['appreciation', '房价年涨幅 %'], ['appreciationVol', '房价波动 %']]],
  ['租房', [['rent', '同等房子月租（万）'], ['rentGrowth', '租金年涨幅 %']]],
  ['你的情况', [['assets', '现有资产（万）'], ['monthlyIncome', '每月结余（万）'], ['investReturn', '投资年化收益 %'], ['years', '模拟年数']]],
];

const opt = (name, salary, growth, volatility, hoursPerWeek, riskPerYear, delayYears, upfrontCost, growthScore) =>
  ({ name, salary, growth, volatility, hoursPerWeek, riskPerYear, delayYears, upfrontCost, growthScore });

Page({
  data: { kind: 'career', common: COMMON, optionFields: OPTION, housingGroups: HOUSING, career: null, housing: null, result: null, busy: false, colors: C.SERIES },

  onLoad(q) {
    const kind = q.kind || 'career';
    wx.setNavigationBarTitle({ title: TITLE[kind] });
    const p = app.globalData.state.profile;
    // 只在用户填写过且允许使用财务数据时带入，否则用示例数字
    const f = (v, d) => (p.permissions.useFinance && v != null ? v : d);
    const income = f(p.annualIncome, 40);
    const career = kind === 'study'
      ? { kind: 'career', years: 10, assets: f(p.assets, 30), monthlyExpense: f(p.monthlyExpense, 1), investReturn: 4, options: [
          opt('直接工作', Math.max(15, income * 0.5), 7, 4, 50, 4, 0, 0, 3),
          opt('读研后工作', Math.max(22, income * 0.7), 9, 4, 50, 3, 3, 6, 4),
        ] }
      : { kind: 'career', years: 5, assets: f(p.assets, 30), monthlyExpense: f(p.monthlyExpense, 1), investReturn: 4, options: [
          opt('保持现在的岗位', income, 5, 3, 45, 3, 0, 0, 3),
          opt('内部转岗做新业务', Math.round(income * 1.15), 9, 6, 52, 5, 0, 0, 4),
        ] };
    const housing = { kind: 'housing', years: 10, assets: Math.max(f(p.assets, 150), 150), price: 450, downPaymentPct: 30, loanRate: 3.1, loanYears: 30, appreciation: 1, appreciationVol: 5, rent: 0.6, rentGrowth: 2, investReturn: 4, monthlyIncome: 2 };
    this.setData({ kind, career, housing });
  },

  onNum(e) {
    const { path } = e.currentTarget.dataset;
    const v = e.detail.value;
    this.setData({ [path]: v === '' || isNaN(Number(v)) ? v : Number(v) });
  },
  onName(e) { this.setData({ [`career.options[${e.currentTarget.dataset.i}].name`]: e.detail.value }); },
  addOption() {
    const os = this.data.career.options;
    this.setData({ 'career.options': os.concat({ ...os[os.length - 1], name: `方案 ${os.length + 1}` }) });
  },
  removeOption(e) {
    const os = this.data.career.options.slice();
    os.splice(e.currentTarget.dataset.i, 1);
    this.setData({ 'career.options': os });
  },

  async run() {
    const body = this.data.kind === 'housing' ? this.data.housing : this.data.career;
    const clean = JSON.parse(JSON.stringify(body), (k, v) => (typeof v === 'string' && k !== 'name' && k !== 'kind' ? Number(v) || 0 : v));
    this.setData({ busy: true });
    try {
      const r = await app.call('/simulate', clean);
      this.setData({
        result: {
          ...r,
          dimensions: (r.dimensions || []).map((d) => ({ ...d, values: d.values.map((v) => ({ ...v, bars: [1, 2, 3, 4, 5].map((n) => n <= v.score) })) })),
        },
      });
      setTimeout(() => C.drawFan(this, '#fan', r.series, clean.years), 50);
    } catch (e) { L.alertError(e); }
    this.setData({ busy: false });
  },
});
