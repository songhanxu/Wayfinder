const L = require('../../utils/labels');
const app = getApp();

Page({
  data: { d: null, done: [], skipped: [], habits: [], mems: [], moods: L.MOOD.slice(1), sleep: '', saving: false },

  onLoad() {
    const draft = app.globalData.draft;
    if (!draft) return wx.navigateBack();
    const s = app.globalData.state;
    const taskTitle = (u) => {
      const g = s.goals.find((x) => x.id === u.goalId);
      const t = g && g.tasks.find((x) => x.id === u.taskId);
      return t ? t.title : '任务';
    };
    const ups = draft.taskUpdates.map((u) => ({ ...u, title: taskTitle(u), keep: true, reason: u.reason || 'other' }));
    const sl = draft.sleep;
    this.draft = draft;
    this.setData({
      d: { summary: draft.summary, mood: draft.mood, stress: draft.stress, events: draft.events, stressSources: (draft.stressSources || []).join('、') },
      done: ups.filter((u) => u.status === 'done'),
      skipped: ups.filter((u) => u.status !== 'done').map((u) => ({ ...u, reasonText: L.REASON_TEXT[u.reason] })),
      habits: (draft.habitUpdates || []).map((u) => {
        const h = s.habits.find((x) => x.id === u.habitId);
        return { ...u, title: h ? h.title : '习惯', keep: true };
      }),
      mems: draft.memoryCandidates.map((m) => ({ text: m, keep: false })),
      sleep: sl ? [sl.bedtime && `${sl.bedtime} 入睡`, sl.wake && `${sl.wake} 起床`, sl.late && '晚睡'].filter(Boolean).join(' · ') : '',
    });
  },

  flip(e) {
    const { list, i } = e.currentTarget.dataset;
    this.setData({ [`${list}[${i}].keep`]: !this.data[list][i].keep });
  },
  pickReason(e) {
    const i = e.currentTarget.dataset.i;
    wx.showActionSheet({
      itemList: L.REASONS.map((k) => L.REASON_TEXT[k]),
      success: (r) => {
        const k = L.REASONS[r.tapIndex];
        this.setData({ [`skipped[${i}].reason`]: k, [`skipped[${i}].reasonText`]: L.REASON_TEXT[k] });
      },
    });
  },
  onSummary(e) { this.setData({ 'd.summary': e.detail.value }); },
  onMood(e) { this.setData({ 'd.mood': Number(e.detail.value) + 1 }); },
  step(e) {
    const v = Math.min(5, Math.max(1, this.data.d.stress + Number(e.currentTarget.dataset.d)));
    this.setData({ 'd.stress': v });
  },

  async save() {
    if (this.data.saving) return;
    const { d, done, skipped, habits, mems } = this.data;
    const strip = ({ title, keep, reasonText, ...u }) => u;
    const body = {
      ...this.draft,
      summary: d.summary,
      mood: d.mood,
      moodLabel: L.MOOD[d.mood],
      stress: d.stress,
      taskUpdates: done.concat(skipped).filter((u) => u.keep).map(strip),
      habitUpdates: habits.filter((u) => u.keep).map(strip),
      keepMemories: mems.filter((m) => m.keep).map((m) => m.text),
    };
    this.setData({ saving: true });
    try {
      const r = await app.act('/journal', { body });
      delete app.globalData.draft;
      app.globalData.wrapUp = r.wrapUp || null;
      wx.showModal({
        title: r.insights && r.insights.length ? `已保存，路书有 ${r.insights.length} 条新发现` : '已保存',
        showCancel: false,
        confirmText: '好',
        success: () => wx.navigateBack(),
      });
    } catch (e) {
      L.alertError(e);
      this.setData({ saving: false });
    }
  },
});
