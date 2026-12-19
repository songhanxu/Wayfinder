// 全局状态：和 iOS 的 Store 一样，每次操作后重新拉取完整状态
const { request, token, openGuest } = require('./utils/api');

App({
  globalData: { account: null, state: null, llm: { enabled: false, model: null }, today: '', demo: false, error: null, booted: false },

  clearSession() {
    Object.assign(this.globalData, { account: null, state: null, demo: false, booted: false, error: null, llm: { enabled: false, model: null } });
  },

  async refresh(recover = true) {
    try {
      if (!token()) {
        if (!this.opening) this.opening = openGuest().finally(() => { this.opening = null; });
        await this.opening;
      }
      const account = await request('/account');
      if (!account.privacyAccepted) {
        Object.assign(this.globalData, { account, state: null, error: null });
        return this.globalData;
      }
      const r = await request('/state');
      Object.assign(this.globalData, { account, state: r.state, llm: r.llm, today: r.today, demo: !!r.demo, error: null });
    } catch (e) {
      if (e.expired && recover) return this.refresh(false);
      this.globalData.error = e.message;
    }
    return this.globalData;
  },

  async boot() {
    this.clearSession();
    await this.refresh();
    if (this.globalData.state && !this.globalData.error) {
      try { await request('/insights/scan', { method: 'POST' }); } catch (e) {}
      await this.refresh();
    }
    this.globalData.booted = true;
    return this.globalData;
  },

  /** 调用接口后刷新全局状态 */
  async act(path, opts = {}) {
    const r = await request(path, { method: opts.method || 'POST', body: opts.body });
    await this.refresh();
    return r;
  },

  /** 只调用、不刷新（对话类接口） */
  call(path, body) {
    return request(path, { method: 'POST', body });
  },
});
