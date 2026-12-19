const D = require('../../utils/date');
const L = require('../../utils/labels');
const app = getApp();

Page({
  data: { title: '', due: '', hours: 1, saving: false },
  onLoad(q) {
    this.goal = q.goal;
    this.setData({ due: app.globalData.today || D.today() });
  },
  onInput(e) { this.setData({ title: e.detail.value }); },
  onDate(e) { this.setData({ due: e.detail.value }); },
  step(e) {
    const h = Math.min(8, Math.max(0.5, this.data.hours + Number(e.currentTarget.dataset.d)));
    this.setData({ hours: h });
  },
  async save() {
    if (!this.data.title.trim()) return;
    this.setData({ saving: true });
    try {
      await app.act(`/goals/${this.goal}/tasks`, { body: { title: this.data.title, due: this.data.due, estimateHours: this.data.hours } });
      wx.navigateBack();
    } catch (e) {
      L.alertError(e);
      this.setData({ saving: false });
    }
  },
});
