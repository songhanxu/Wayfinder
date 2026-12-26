const L = require('../../utils/labels');
const app = getApp();

Page({
  data: { name: '', occupation: '', hours: 6, busy: '' },
  onInput(e) { this.setData({ [e.currentTarget.dataset.k]: e.detail.value }); },
  step(e) {
    this.setData({ hours: Math.min(40, Math.max(1, this.data.hours + Number(e.currentTarget.dataset.d))) });
  },
  async go(fn, busy) {
    this.setData({ busy });
    try {
      await fn();
      wx.reLaunch({ url: '/pages/today/today', success: () => {
        if (busy === 'start') wx.navigateTo({url:'/pages/goal-new/goal-new'});
      }});
    } catch (e) {
      L.alertError(e);
      this.setData({ busy: '' });
    }
  },
  start() {
    if (!this.data.name.trim()) return;
    this.go(() => app.act('/profile', { method: 'PUT', body: { name: this.data.name.trim(), occupation: this.data.occupation.trim(), weeklyHours: this.data.hours } }), 'start');
  },
  demo() { this.go(() => app.act('/demo'), 'demo'); },
  login() { wx.navigateTo({ url: '/pages/login/login' }); },
});
