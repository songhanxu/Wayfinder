const api = require('../../utils/api');
const L = require('../../utils/labels');
const app = getApp();

Page({
  data: { sms: !!(app.globalData.account && app.globalData.account.smsAvailable), username:'', password:'', phone: '', code: '', cooldown: 0, sending: false, logging: false, devCode: '', error: '', phoneOK: false, codeOK: false },

  onUnload() { clearInterval(this.timer); },

  onPhone(e) {
    const phone = e.detail.value.replace(/\D/g, '').slice(0, 11);
    this.setData({ phone, phoneOK: /^1[3-9]\d{9}$/.test(phone) });
    return phone;
  },
  onCode(e) {
    const code = e.detail.value.replace(/\D/g, '').slice(0, 6);
    this.setData({ code, codeOK: code.length === 6 });
    if (code.length === 6 && this.data.phoneOK) this.login();
    return code;
  },

  async send() {
    if (!this.data.phoneOK || this.data.cooldown > 0 || this.data.sending) return;
    this.setData({ sending: true, error: '' });
    try {
      const r = await api.request('/auth/sms/send', { body: { phone: this.data.phone } });
      this.setData({ devCode: r.devCode || '', ...(r.devCode ? { code: r.devCode, codeOK: true } : {}) });
      this.countdown(r.cooldown || 60);
    } catch (e) {
      this.setData({ error: e.message });
    }
    this.setData({ sending: false });
  },

  countdown(n) {
    clearInterval(this.timer);
    this.setData({ cooldown: n });
    this.timer = setInterval(() => {
      const c = this.data.cooldown - 1;
      this.setData({ cooldown: c });
      if (c <= 0) clearInterval(this.timer);
    }, 1000);
  },

  credentials(e) { this.setData({[e.currentTarget.dataset.key]:e.detail.value}); },
  async passwordAuth(e) {
    const {username,password,logging}=this.data;
    if (logging || !username.trim() || !password) return;
    this.setData({logging:true,error:''});
    try {
      const r=await api.request('/auth/password/'+e.currentTarget.dataset.action,{body:{username,password}});
      api.setToken(r.token);
      this.setData({password:''});
      await app.boot();
      wx.reLaunch({url:'/pages/today/today'});
    } catch (err) {
      this.setData({logging:false,error:err.message});
    }
  },
  async login() {
    if (this.data.logging || !this.data.phoneOK || !this.data.codeOK) return;
    this.setData({ logging: true, error: '' });
    try {
      const r = await api.request('/auth/sms/login', { body: { phone: this.data.phone, code: this.data.code } });
      api.setToken(r.token);
      wx.vibrateShort({ type: 'medium' });
      await app.boot();
      L.toast(r.created ? '注册成功' : '已登录');
      wx.reLaunch({ url: '/pages/today/today' });
    } catch (e) {
      this.setData({ error: e.message, code: '', codeOK: false, devCode: '', logging: false });
    }
  },
});
