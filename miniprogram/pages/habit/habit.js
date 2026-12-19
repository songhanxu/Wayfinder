const D = require('../../utils/date');
const L = require('../../utils/labels');
const app = getApp();

Page({
  data: { vm: null, busy: '' },
  onLoad(q) {
    this.id = q.id;
    this.render();
  },

  render() {
    const { state: s, today } = app.globalData;
    const h = s && s.habits.find((x) => x.id === this.id);
    if (!h) return this.setData({ vm: { missing: true } });
    wx.setNavigationBarTitle({ title: h.title });
    const log = h.logs.find((l) => l.date === today);
    const r = h.redesigns[h.redesigns.length - 1];
    this.setData({
      vm: {
        title: h.title,
        today: !log ? 'none' : log.done ? 'done' : 'miss',
        foot: `触发场景：${h.cue || '未设置'} · 标准：${h.target || '完成即可'}`,
        logs: h.logs.slice().reverse().slice(0, 14).map((l) => {
          const j = s.journals.find((x) => x.date === l.date);
          return {
            date: `${D.label(l.date)} ${D.weekday(l.date)}`,
            done: l.done,
            text: (l.done ? '做到了' : '没做到') + (l.value ? ` · ${l.value}` : '') + (l.source === 'journal' ? ' · 来自复盘' : ''),
            mood: j ? `当天${L.MOOD[j.mood]} · 压力 ${j.stress}/5` : '',
          };
        }),
        redesign: r && { ...r, applied: r.appliedAt ? `已于 ${D.label(r.appliedAt.slice(0, 10))} 采用` : '', changes: !!(r.newTitle || r.newTarget || r.newCue) },
        hasRedesign: h.redesigns.length > 0,
      },
    });
  },

  async run(fn, busy) {
    this.setData({ busy: busy || 'x' });
    try {
      await fn();
      this.render();
    } catch (e) {
      L.alertError(e);
    } finally {
      this.setData({ busy: '' });
    }
  },

  log(e) {
    const v = e.currentTarget.dataset.v === '1';
    const cur = this.data.vm.today;
    const done = (v && cur === 'done') || (!v && cur === 'miss') ? null : v;
    this.run(() => app.act(`/habits/${this.id}/log`, { body: { date: app.globalData.today, done } }));
  },
  redesign() { this.run(() => app.act(`/habits/${this.id}/redesign`), 'redesign'); },
  apply() { this.run(() => app.act(`/habits/${this.id}/redesign/apply`), 'apply'); },
  remove() {
    wx.showModal({
      title: '删除习惯',
      content: `删除「${this.data.vm.title}」和它的打卡记录？`,
      confirmText: '删除',
      confirmColor: '#fa5151',
      success: async (r) => {
        if (!r.confirm) return;
        try {
          await app.act(`/habits/${this.id}`, { method: 'DELETE' });
          wx.navigateBack();
        } catch (e) { L.alertError(e); }
      },
    });
  },
});
