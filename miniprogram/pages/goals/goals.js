const D = require('../../utils/date');
const L = require('../../utils/labels');
const app = getApp();

Page({
  data: { tab: 0, vm: null },

  onShow() {
    if (app.globalData.state) this.render();
    app.refresh().then(() => this.render());
  },
  async onPullDownRefresh() {
    await app.refresh();
    this.render();
    wx.stopPullDownRefresh();
  },

  render() {
    const { state: s, today } = app.globalData;
    if (!s) return;
    const order = { active: 0, paused: 1, done: 2 };
    const goals = s.goals.slice().sort((a, b) => order[a.status] - order[b.status]).map((g) => {
      const p = L.progress(g, today);
      const j = L.lastMention(g, s.journals);
      return {
        id: g.id, title: g.title, status: g.status,
        tag: g.status === 'paused' ? '已暂停' : g.status === 'done' ? '已达成' : L.HORIZON[g.horizon] || '目标',
        tagClass: g.status === 'done' ? 'green' : g.status === 'paused' ? '' : 'link',
        deadline: `截止 ${D.label(g.deadline)}`,
        rate: L.pct(p.rate), expected: L.pct(p.expected),
        behind: p.expected - p.rate > 0.1 && g.status === 'active',
        mention: j ? `${D.relative(j.date, today)}复盘提到：${j.events[0] || j.summary}` : '',
      };
    });
    const habits = s.habits.map((h) => ({
      id: h.id, title: h.title, cue: h.cue,
      count: h.logs.filter((l) => l.done && D.diff(today, l.date) < 14).length,
      dots: Array.from({ length: 14 }, (_, i) => {
        const d = D.addDays(today, i - 13);
        const l = h.logs.find((x) => x.date === d);
        return !l ? '' : l.done ? 'ok' : 'no';
      }),
    }));
    const reports = s.reports.map((r) => {
      const g = s.goals.find((x) => x.id === r.goalId);
      return { id: r.id, goal: g ? g.title : '', range: `${D.label(r.from)} – ${D.label(r.to)}`, rate: L.pct(r.completionRate) };
    });
    this.setData({ vm: { goals, habits, reports } });
  },

  setTab(e) { this.setData({ tab: Number(e.currentTarget.dataset.i) }); },
  newGoal() { wx.navigateTo({ url: '/pages/goal-new/goal-new' }); },
  newHabit() { wx.navigateTo({ url: '/pages/habit-new/habit-new' }); },
  openGoal(e) { wx.navigateTo({ url: `/pages/goal/goal?id=${e.currentTarget.dataset.id}` }); },
  openHabit(e) { wx.navigateTo({ url: `/pages/habit/habit?id=${e.currentTarget.dataset.id}` }); },
  openReport(e) { wx.navigateTo({ url: `/pages/report/report?id=${e.currentTarget.dataset.id}` }); },
});
