const D = require('../../utils/date');
const L = require('../../utils/labels');
const { request } = require('../../utils/api');
const app = getApp();

Page({
  data: { title: '', why: '', fixed: true, deadline: '', minDate: '', hours: 6, suggestions: null, saving: false },

  onLoad() {
    const t = app.globalData.today || D.today();
    const p = app.globalData.state && app.globalData.state.profile;
    this.setData({ deadline: D.addDays(t, 84), minDate: D.addDays(t, 1), hours: (p && p.weeklyHours) || 6 });
    request('/goals/suggestions?reservePlan=1').then((s) => this.setData({ suggestions: s || [] })).catch(() => this.setData({ suggestions: [] }));
  },

  onInput(e) { this.setData({ [e.currentTarget.dataset.k]: e.detail.value }); },
  setFixed(e) { this.setData({ fixed: e.currentTarget.dataset.v === '1' }); },
  onDate(e) { this.setData({ deadline: e.detail.value }); },
  step(e) {
    const h = Math.min(40, Math.max(1, this.data.hours + Number(e.currentTarget.dataset.d)));
    this.setData({ hours: h });
  },
  pick(e) {
    const x = this.data.suggestions[e.currentTarget.dataset.i];
    const t = app.globalData.today || D.today();
    this.setData({ title: x.title, fixed: x.deadlineType === 'fixed', deadline: D.addDays(t, x.weeks * 7) });
  },

  async save() {
    if (!this.data.title.trim() || this.data.saving) return;
    this.setData({ saving: true });
    wx.showLoading({ title: '正在生成计划' });
    try {
      const preview = await request('/goals/preview', {
        body: { title: this.data.title, why: this.data.why, deadline: this.data.deadline, deadlineType: this.data.fixed ? 'fixed' : 'flexible', weeklyHours: this.data.hours },
      });
      wx.hideLoading();
      this.setData({ preview, saving:false });
    } catch (e) {
      wx.hideLoading();
      L.alertError(e);
      this.setData({ saving:false });
    }
  },
  back() { if (!this.data.saving) this.setData({preview:null}); },
  remove(e) {
    if (!this.data.saving) this.setData({'preview.tasks':this.data.preview.tasks.filter(t=>t.id!==e.currentTarget.dataset.id)});
  },
  async confirm() {
    const {preview,saving}=this.data;
    if (saving || !preview || !preview.tasks.length) return;
    this.setData({saving:true});
    try {
      const g=await app.act('/goals/confirm',{body:preview});
      wx.redirectTo({ url: `/pages/goal/goal?id=${g.id}` });
    } catch (e) {
      wx.hideLoading();
      L.alertError(e);
      this.setData({ saving: false });
    }
  },
});
