const D = require('../../utils/date');
const L = require('../../utils/labels');
const T = require('../../utils/tasks');
const C = require('../../utils/chart');
const { request } = require('../../utils/api');
const app = getApp();

Page({
  ...T.actions,
  data: { vm: null, factors: [], showEvidence: false, busy: '' },

  onLoad(q) {
    this.id = q.id;
    this.render();
    this.loadFactors();
  },
  onShow() {
    if (this.shown) app.refresh().then(() => this.render());
    this.shown = true;
  },

  async loadFactors() {
    try {
      const f = await request(`/goals/${this.id}/factors`);
      this.setData({ factors: f || [] });
    } catch (e) {}
  },

  render() {
    const { state: s, today } = app.globalData;
    const g = s && s.goals.find((x) => x.id === this.id);
    if (!g) return this.setData({ vm: { missing: true } });
    wx.setNavigationBarTitle({ title: g.title });
    const p = L.progress(g, today);
    const active = g.tasks.filter((t) => !t.rescheduled);
    const missed = active.filter((t) => t.status === 'skipped' || (t.status === 'todo' && t.due < today)).length;
    const fixed = g.deadlineType === 'fixed';
    const adj = g.adjustments.find((a) => a.status === 'pending');
    const score = Math.round(g.feasibility.score);
    this.setData({
      vm: {
        id: g.id, title: g.title, status: g.status, why: g.why, fixed,
        meta: `进度 ${p.done}/${p.total} 项 · 每周 ${g.weeklyHours} 小时`,
        deadline: `${fixed ? '考试' : '截止'} ${D.label(g.deadline)}`,
        rate: L.pct(p.rate),
        adj: adj && { ...adj, cause: L.CAUSE[adj.diagnosis.cause] || '' },
        missedHead: missed > 0 ? `有 ${missed} 项任务没跟上` : '计划进行顺利',
        missedSub: missed > 0 ? '我会结合你的生活记录分析原因，再提出调整方案' : '如果觉得节奏不合适，也可以主动调整',
        feas: { ...g.feasibility, score, color: score >= 70 ? 'var(--green)' : score >= 45 ? 'var(--amber)' : 'var(--red)' },
        milestones: g.milestones.map((m) => ({
          ...m,
          icon: today > m.end ? '✓' : today >= m.start ? '●' : '○',
          on: today >= m.start,
          range: `${D.label(m.start)}–${D.label(m.end)}`,
          tasks: g.tasks.filter((t) => t.milestoneId === m.id).map((t) => T.taskVM(t, g.title, today)),
        })),
        history: g.adjustments.filter((a) => a.status !== 'pending').map((a) => ({
          id: a.id, cause: L.CAUSE[a.diagnosis.cause] || '', summary: a.proposal.summary,
          meta: `${D.label(a.createdAt.slice(0, 10))} · ${a.status === 'accepted' ? '已采纳' : '未采纳'}`,
        })),
        reports: s.reports.filter((r) => r.goalId === g.id).map((r) => ({
          id: r.id, range: `${D.label(r.from)} – ${D.label(r.to)}`, text: `完成率 ${L.pct(r.completionRate)}% · ${r.gap}`,
        })),
      },
    });
    setTimeout(() => C.drawRoute(this, '#route', g, today), 50);
  },

  async run(fn, busy) {
    if (busy) this.setData({ busy });
    try {
      const r = await fn();
      this.render();
      return r;
    } catch (e) {
      L.alertError(e);
    } finally {
      if (busy) this.setData({ busy: '' });
    }
  },

  toggleType() {
    this.run(() => app.act(`/goals/${this.id}`, { method: 'PATCH', body: { deadlineType: this.data.vm.fixed ? 'flexible' : 'fixed' } }));
  },
  diagnose() {
    this.run(() => app.act(`/goals/${this.id}/diagnose`), 'diagnose');
  },
  toggleEvidence() { this.setData({ showEvidence: !this.data.showEvidence }); },
  decide(e) {
    const accept = e.currentTarget.dataset.accept === '1';
    this.run(() => app.act(`/goals/${this.id}/adjustments/${this.data.vm.adj.id}`, { body: { accept } }), accept ? 'accept' : 'keep');
  },
  async makeReport() {
    const r = await this.run(() => app.act(`/goals/${this.id}/report`), 'report');
    if (r && r.id) wx.navigateTo({ url: `/pages/report/report?id=${r.id}` });
  },
  openReport(e) { wx.navigateTo({ url: `/pages/report/report?id=${e.currentTarget.dataset.id}` }); },
  addTask() { wx.navigateTo({ url: `/pages/task-new/task-new?goal=${this.id}` }); },
  pause() {
    this.run(() => app.act(`/goals/${this.id}`, { method: 'PATCH', body: { status: this.data.vm.status === 'paused' ? 'active' : 'paused' } }));
  },
  finish() {
    this.run(() => app.act(`/goals/${this.id}`, { method: 'PATCH', body: { status: 'done' } }));
  },
  remove() {
    wx.showModal({
      title: '删除目标',
      content: `删除「${this.data.vm.title}」及其所有任务和报告？`,
      confirmText: '删除',
      confirmColor: '#fa5151',
      success: async (r) => {
        if (!r.confirm) return;
        try {
          await app.act(`/goals/${this.id}`, { method: 'DELETE' });
          wx.navigateBack();
        } catch (e) { L.alertError(e); }
      },
    });
  },
});
