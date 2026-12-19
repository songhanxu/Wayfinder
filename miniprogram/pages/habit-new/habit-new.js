const L = require('../../utils/labels');
const app = getApp();

Page({
  data: { title: '', cue: '', target: '', saving: false },
  onInput(e) { this.setData({ [e.currentTarget.dataset.k]: e.detail.value }); },
  async save() {
    if (!this.data.title.trim()) return;
    this.setData({ saving: true });
    try {
      await app.act('/habits', { body: { title: this.data.title, cue: this.data.cue, target: this.data.target } });
      wx.navigateBack();
    } catch (e) {
      L.alertError(e);
      this.setData({ saving: false });
    }
  },
});
