const D = require('../../utils/date');
const L = require('../../utils/labels');
const app = getApp();

Page({
  data: { vm: null },
  onLoad(q) {
    const s = app.globalData.state;
    const r = s && s.reports.find((x) => x.id === q.id);
    if (!r) return this.setData({ vm: { missing: true } });
    const g = s.goals.find((x) => x.id === r.goalId);
    this.setData({
      vm: {
        ...r,
        rate: L.pct(r.completionRate),
        overall: L.pct(r.overallRate != null ? r.overallRate : r.completionRate),
        expected: L.pct(r.expectedRate),
        foot: `${g ? g.title : ''} · ${D.label(r.from)} – ${D.label(r.to)}`,
        quotes: (r.quotes || []).map((x) => ({ ...x, date: D.label(x.date) })),
      },
    });
  },
});
