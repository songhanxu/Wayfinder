const api = require('../../utils/api');
const app = getApp();

Page({
  data: { debug: api.debug, error: '', url: '', busy: false },
  onLoad() {
    this.setData({ error: app.globalData.error || '', url: api.server() });
  },
  onInput(e) { this.setData({ url: e.detail.value }); },
  async retry() {
    this.setData({ busy: true });
    api.setServer(this.data.url);
    await app.boot();
    this.setData({ busy: false });
    if (app.globalData.error) this.setData({ error: app.globalData.error });
    else wx.reLaunch({ url: '/pages/today/today' });
  },
});
