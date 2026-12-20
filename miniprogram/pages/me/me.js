const L = require('../../utils/labels');
const api = require('../../utils/api');
const app = getApp();

const PERMS = [
  { key: 'useJournal', title: '读取生活记录', desc: '用于发现规律、诊断计划落后的原因' },
  { key: 'useFinance', title: '使用财务数据', desc: '用于人生模拟和目标可行性分析' },
  { key: 'proactive', title: '主动提醒', desc: '每天最多 2 条，22:00 至次日 8:00 静默，忽略后 7 天内不再提醒同一问题' },
];
const SOURCE = { user: '你填写的', journal: '来自日记' };

Page({
  data: { debug: api.debug, vm: null, newMemory: '', server: '' },

  onShow() {
    this.setData({ server: api.server() });
    if (app.globalData.state) this.render();
    app.refresh().then(() => this.render());
  },

  render() {
    const { state: s, llm, demo } = app.globalData;
    if (!s) return;
    const p = s.profile;
    const wan = (v) => (v == null ? '未填写' : `${v} 万`);
    this.setData({
      vm: {
        initial: (p.name || '我').slice(0, 1),
        name: p.name || '我的画像',
        meta: [p.occupation, p.age ? `${p.age} 岁` : '', p.yearsExp ? `工作 ${p.yearsExp} 年` : ''].filter(Boolean).join(' · '),
        basics: [
          ['每周可投入', `${p.weeklyHours} 小时`],
          ['学历', p.education || '未填写'],
          ['年收入', wan(p.annualIncome)],
          ['资产', wan(p.assets)],
        ].concat(p.skills.length ? [['技能', p.skills.join('、')]] : [], p.priorities.length ? [['看重', p.priorities.join('、')]] : []),
        perms: PERMS.map((x) => ({ ...x, on: !!p.permissions[x.key] })),
        memory: s.memory.map((m) => ({ ...m, meta: `${L.MEMORY[m.category] || ''} · ${SOURCE[m.source] || '路书发现'}` })),
        memHead: `长期记忆（${s.memory.filter((m) => m.aiUsable).length}/${s.memory.length} 条允许 AI 使用）`,
        model: llm.enabled ? llm.model || '已配置' : '规则分析',
        loggedIn: !!(app.globalData.account && app.globalData.account.loggedIn && !app.globalData.account.anonymous),
        account: app.globalData.account,
        phone: ((app.globalData.account && app.globalData.account.identities) || []).filter((i) => i.provider === 'phone').map((i) => i.identifier)[0] || '已登录',
        demo,
      },
    });
  },

  async run(fn) {
    try {
      await fn();
      this.render();
    } catch (e) {
      L.alertError(e);
    }
  },

  edit() { wx.navigateTo({ url: '/pages/profile-edit/profile-edit' }); },
  records() { wx.navigateTo({ url: '/pages/records/records' }); },
  explore() { wx.navigateTo({ url: '/pages/explore/explore' }); },

  setCloud(e) {
    const a = app.globalData.account;
    const enabled = e.detail.value;
    this.run(async () => {
      try {
        await app.act('/account/ai', { body: { enabled, provider: a.aiProvider, version: a.privacyVersion } });
      } finally { this.render(); }
    });
  },
  setPerm(e) {
    const p = app.globalData.state.profile.permissions;
    const next = { ...p, [e.currentTarget.dataset.key]: e.detail.value };
    this.run(() => app.act('/profile', { method: 'PUT', body: { permissions: next } }));
  },
  setMemory(e) {
    this.run(() => app.act(`/memory/${e.currentTarget.dataset.id}`, { method: 'PATCH', body: { aiUsable: e.detail.value } }));
  },
  memoryMenu(e) {
    const id = e.currentTarget.dataset.id;
    wx.showActionSheet({
      itemList: ['删除这条记忆'],
      itemColor: '#fa5151',
      success: () => this.run(() => app.act(`/memory/${id}`, { method: 'DELETE' })),
    });
  },
  onMemory(e) { this.setData({ newMemory: e.detail.value }); },
  addMemory() {
    const content = this.data.newMemory.trim();
    if (!content) return;
    this.run(async () => {
      await app.act('/memory', { body: { content, category: 'fact' } });
      this.setData({ newMemory: '' });
    });
  },

  onServer(e) { this.setData({ server: e.detail.value }); },
  async connect() {
    api.setServer(this.data.server);
    wx.showLoading({ title: '连接中' });
    await app.boot();
    wx.hideLoading();
    if (app.globalData.error) L.alertError(new Error(app.globalData.error));
    else {
      L.toast('已连接');
      this.render();
    }
  },

  login() { wx.navigateTo({ url: '/pages/login/login' }); },
  legal(e) { wx.navigateTo({ url: '/pages/privacy/privacy?doc=' + e.currentTarget.dataset.doc }); },
  logout() {
    wx.showModal({
      title: '退出登录',
      content: '退出后这台设备会回到未登录状态，账号里的数据仍然保留，重新登录即可看到',
      confirmText: '退出',
      confirmColor: '#fa5151',
      success: async (r) => {
        if (!r.confirm) return;
        try { await api.request('/auth/logout', { body: {} }); } catch (e) {}
        api.setToken('');
        await app.boot();
        wx.reLaunch({ url: '/pages/today/today' });
      },
    });
  },
  deleteAccount() {
    wx.showModal({
      title: '注销账号',
      content: '账号和它的全部数据（目标、复盘、记忆）都会被永久删除，无法恢复',
      confirmText: '注销',
      confirmColor: '#fa5151',
      success: async (r) => {
        if (!r.confirm) return;
        try {
          await api.request('/account', { method: 'DELETE' });
          api.setToken('');
          await app.boot();
          wx.reLaunch({ url: '/pages/today/today' });
        } catch (e) { L.alertError(e); }
      },
    });
  },

  demo() { this.run(() => app.act('/demo')); },
  exitDemo() { this.run(() => app.act('/demo/exit')); },
  reset() {
    wx.showModal({
      title: '清空所有数据',
      content: '目标、日记、记忆都会被删除，无法恢复',
      confirmText: '清空',
      confirmColor: '#fa5151',
      success: (r) => {
        if (r.confirm) this.run(async () => {
          await app.act('/reset');
          wx.reLaunch({ url: '/pages/welcome/welcome' });
        });
      },
    });
  },
});
