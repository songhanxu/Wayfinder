const D = require('../../utils/date');
const L = require('../../utils/labels');
const C = require('../../utils/chart');
const { request } = require('../../utils/api');
const app = getApp();

Page({
  data: { tab: 0, goalIndex: 0, goalNames: ['全部复盘'], list: [], empty: '', patterns: [], trends: null },

  onShow() {
    this.render();
    this.loadPatterns();
  },

  setTab(e) {
    this.setData({ tab: Number(e.currentTarget.dataset.i) });
    if (this.data.tab === 1) this.drawTrend();
  },
  onGoal(e) {
    this.setData({ goalIndex: Number(e.detail.value) });
    this.render();
  },

  render() {
    const { state: s, today } = app.globalData;
    if (!s) return;
    const goals = s.goals;
    const g = this.data.goalIndex ? goals[this.data.goalIndex - 1] : null;
    const related = (j) => j.taskUpdates.some((u) => u.goalId === g.id) || g.tasks.some((t) => t.evidence === j.id);
    const js = g ? s.journals.filter(related) : s.journals;
    const dayProgress = (date) => {
      const ts = [];
      goals.filter((x) => !g || x.id === g.id).forEach((x) => x.tasks.forEach((t) => { if (!t.rescheduled && t.due === date) ts.push(t); }));
      const hs = s.habits.map((h) => h.logs.find((l) => l.date === date)).filter(Boolean);
      const parts = [];
      if (ts.length) parts.push(`任务 ${ts.filter((t) => t.status === 'done').length}/${ts.length}`);
      if (hs.length) parts.push(`习惯 ${hs.filter((l) => l.done).length}/${hs.length}`);
      return parts.join(' · ');
    };
    const list = js.map((j) => ({
      id: j.id,
      day: D.parse(j.date).getDate(),
      week: D.weekday(j.date),
      color: L.MOOD_COLOR[j.mood],
      meta: `${L.MOOD[j.mood]} · 压力 ${j.stress}/5${j.sleep && j.sleep.bedtime ? ` · ${j.sleep.bedtime} 入睡` : ''}`,
      summary: j.summary,
      progress: dayProgress(j.date),
      tags: j.tags.map((t) => ({ t, c: t === '晚睡' ? 'red' : t === '目标进展' ? 'green' : '' })),
    }));

    const recent = s.journals.filter((j) => D.diff(today, j.date) < 28);
    let trends = null;
    if (recent.length >= 3) {
      const count = {};
      recent.forEach((j) => (j.stressSources || []).forEach((k) => { count[k] = (count[k] || 0) + 1; }));
      trends = {
        stats: [
          ['记录', `${recent.length} 天`],
          ['平均心情', `${(recent.reduce((a, j) => a + j.mood, 0) / recent.length).toFixed(1)} / 5`],
          ['高压日（压力 ≥ 4）', `${recent.filter((j) => j.stress >= 4).length} 天`],
          ['晚睡（晚于 23:30）', `${recent.filter((j) => j.sleep && j.sleep.late).length} 天`],
        ],
        sources: Object.keys(count).sort((a, b) => count[b] - count[a]).map((k) => ({ k, n: count[k], pct: Math.round((count[k] / recent.length) * 100) })),
      };
      this.recent = recent.slice().sort((a, b) => a.date.localeCompare(b.date));
    }
    this.setData({
      goalNames: ['全部复盘'].concat(goals.map((x) => x.title)),
      list,
      empty: g ? '还没有和这个目标有关的复盘' : '还没有记录',
      trends,
    });
    if (this.data.tab === 1) this.drawTrend();
  },

  async loadPatterns() {
    try {
      const ps = await request('/patterns');
      this.setData({ patterns: (ps || []).map((p) => ({ ...p, open: false, applied: '' })) });
    } catch (e) {}
  },

  drawTrend() {
    const js = this.recent;
    if (!js || !js.length) return;
    const today = app.globalData.today;
    const first = js[0].date;
    const span = Math.max(1, D.diff(today, first));
    const pts = (k) => js.map((j) => [D.diff(j.date, first) / span, j[k]]);
    setTimeout(() => C.getCanvas(this, '#trend').then((c) => c && C.drawLines(c, {
      yMin: 1, yMax: 5, right: 24,
      yTicks: [1, 3, 5].map((v) => ({ v, label: String(v) })),
      xLabels: [{ x: 0, label: D.label(first) }, { x: 1, label: D.label(today) }],
      series: [
        { points: pts('mood'), color: C.SERIES[0], width: 2 },
        { points: pts('stress'), color: C.SERIES[1], width: 2 },
      ],
    })), 50);
  },

  toggle(e) {
    const i = e.currentTarget.dataset.i;
    this.setData({ [`patterns[${i}].open`]: !this.data.patterns[i].open });
  },
  async apply(e) {
    const i = e.currentTarget.dataset.i;
    try {
      const r = await app.act(`/patterns/${this.data.patterns[i].id}/apply`);
      this.setData({ [`patterns[${i}].applied`]: r.message || '已调整' });
    } catch (err) { L.alertError(err); }
  },

  open(e) { wx.navigateTo({ url: `/pages/entry/entry?id=${e.currentTarget.dataset.id}` }); },
  menu(e) {
    const id = e.currentTarget.dataset.id;
    wx.showActionSheet({
      itemList: ['删除这条复盘'],
      itemColor: '#fa5151',
      success: async () => {
        try {
          await app.act(`/journal/${id}`, { method: 'DELETE' });
          this.render();
        } catch (err) { L.alertError(err); }
      },
    });
  },
  toReview() { wx.switchTab({ url: '/pages/review/review' }); },
});
