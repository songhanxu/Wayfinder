const api = require('../../utils/api');
const L = require('../../utils/labels');
const app = getApp();

Page({
  data: { version: '', agreed: false, busy: false, loggedIn: false },

  onLoad(options) {
    const a = app.globalData.account || {};
    this.setData({ version: a.privacyVersion || '' });
    if (options.doc === 'privacy' || options.doc === 'terms') {
      this.setData({ reading: true });
      wx.setNavigationBarTitle({ title: options.doc === 'privacy' ? '隐私政策' : '用户协议' });
      wx.request({
        url: api.server() + '/legal/' + options.doc + '.json',
        success: r => this.setData({ paragraphs: r.data && r.data.paragraphs || [], finished: true }),
        fail: () => this.setData({ finished: true }),
      });
    }
  },

  open(e) {
    wx.navigateTo({ url: '/pages/privacy/privacy?doc=' + e.currentTarget.dataset.doc });
  },

  toggle() { this.setData({ agreed: !this.data.agreed }); },

  async agree() {
    if (!this.data.agreed || this.data.busy) return;
    this.setData({ busy: true });
    try {
      await api.request('/account/privacy', { body: { version: this.data.version } });
      await app.refresh();
      wx.reLaunch({ url: '/pages/today/today' });
    } catch (e) {
      L.alertError(e);
      this.setData({ busy: false });
    }
  },
});
