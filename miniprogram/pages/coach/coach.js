const SCENARIOS = require('../../utils/scenarios');
const app = getApp();

Page({
  data: { list: [] },
  onShow() {
    const coach = (app.globalData.state && app.globalData.state.coach) || [];
    this.setData({
      list: SCENARIOS.map((s) => {
        const h = coach.filter((c) => c.scenarioId === s.id);
        return { ...s, hist: h.length ? `练过 ${h.length} 次 · 最近 ${h[0].evaluation.overall} 分` : '' };
      }),
    });
  },
  open(e) { wx.navigateTo({ url: `/pages/practice/practice?id=${e.currentTarget.dataset.id}` }); },
});
