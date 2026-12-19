const L = require('../../utils/labels');
const app = getApp();

const RISK = ['low', 'medium', 'high'];
const str = (v) => (v == null ? '' : String(v));
const num = (v, d) => (v === '' || isNaN(Number(v)) ? d : Number(v));
const opt = (v) => (String(v).trim() === '' || isNaN(Number(v)) ? null : Number(v));
const split = (s) => String(s).split(/[，,、\s]+/).filter(Boolean);

Page({
  data: { f: null, risks: ['稳健', '平衡', '进取'], riskIndex: 1, saving: false },

  onLoad() {
    const p = app.globalData.state.profile;
    this.setData({
      f: {
        name: p.name, occupation: p.occupation, education: p.education,
        age: str(p.age), yearsExp: str(p.yearsExp), weeklyHours: str(p.weeklyHours),
        annualIncome: str(p.annualIncome), assets: str(p.assets), monthlyExpense: str(p.monthlyExpense),
        skills: p.skills.join('，'), priorities: p.priorities.join('，'),
      },
      riskIndex: Math.max(0, RISK.indexOf(p.riskPreference)),
    });
  },

  onInput(e) { this.setData({ [`f.${e.currentTarget.dataset.k}`]: e.detail.value }); },
  onRisk(e) { this.setData({ riskIndex: Number(e.detail.value) }); },

  async save() {
    const p = app.globalData.state.profile;
    const f = this.data.f;
    const body = {
      ...p,
      name: f.name.trim(), occupation: f.occupation.trim(), education: f.education.trim(),
      age: num(f.age, p.age), yearsExp: num(f.yearsExp, p.yearsExp), weeklyHours: num(f.weeklyHours, p.weeklyHours),
      annualIncome: opt(f.annualIncome), assets: opt(f.assets), monthlyExpense: opt(f.monthlyExpense),
      riskPreference: RISK[this.data.riskIndex],
      skills: split(f.skills), priorities: split(f.priorities),
    };
    this.setData({ saving: true });
    try {
      await app.act('/profile', { method: 'PUT', body });
      wx.navigateBack();
    } catch (e) {
      L.alertError(e);
      this.setData({ saving: false });
    }
  },
});
