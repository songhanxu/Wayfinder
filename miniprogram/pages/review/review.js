const D = require('../../utils/date');
const L = require('../../utils/labels');
const { request } = require('../../utils/api');
const app = getApp();

const FALLBACK = '今天过得怎么样？可以随便说说，发生了什么、心情如何都行。';

Page({
  data: { messages: [{ role: 'assistant', content: FALLBACK }], userTurns: 0, opening: null, wrapUp: null, input: '', thinking: false, error: '', bottom: 'end', extracting: false, lightening: false },

  onLoad() {
    this.loadOpening();
  },
  onShow() {
    const g = app.globalData;
    if (g.wrapUp !== undefined) {
      // 从确认页保存回来：显示小结，开始新的一轮
      this.setData({ wrapUp: g.wrapUp, messages: [{ role: 'assistant', content: FALLBACK }], userTurns: 0 });
      delete g.wrapUp;
      this.loadOpening(true);
    } else if (this.day && this.day !== g.today) {
      this.loadOpening(true);
    } else if (this.loaded) {
      this.loadOpening();
    }
    this.loaded = true;
  },

  /** 成长 → 复盘：根据今天的任务、习惯和落后情况生成开场和今日清单 */
  async loadOpening(resetGreeting) {
    const today = app.globalData.today || D.today();
    if (resetGreeting || this.day !== today) this.setData({previewId:''});
    this.day = today;
    try {
      const o = await request(`/review/opening?date=${today}`);
      const opening = {
        tasks: o.tasks.map((t) => ({ ...t, meta: `${t.due < today ? '逾期' : '今天'} · ${t.goalTitle}` })),
        habits: o.habits.map((h) => ({ ...h, state: h.done == null ? 'none' : h.done ? 'done' : 'miss' })),
      };
      const m = this.data.messages;
      const patch = { opening };
      if (resetGreeting || (m.length === 1 && m[0].role === 'assistant')) patch.messages = [{ role: 'assistant', content: o.greeting }];
      this.setData(patch);
    } catch (e) {}
  },

  scrollEnd() {
    this.setData({ bottom: '' });
    this.setData({ bottom: 'end' });
  },

  onInput(e) { this.setData({ input: e.detail.value }); },

  async send() {
    const content = this.data.input.trim();
    if (!content || this.data.thinking) return;
    const messages = this.data.messages.concat({ role: 'user', content });
    this.setData({ messages, previewId:'', input: '', thinking: true, error: '', userTurns: this.data.userTurns + 1 });
    this.scrollEnd();
    try {
      const r = await request('/journal/reply', { body:{ messages, date: app.globalData.today }, progress:progress=>{ this.setData({progress}); this.scrollEnd(); } });
      if (r.reply) this.setData({ previewId:r.previewId || '', messages: messages.concat({ role: 'assistant', content: r.reply }) });
      if (r.error) this.setData({ error: r.error });
      if (r.created) {
        await app.refresh();
        this.loadOpening();
      }
    } catch (e) {
      this.setData({ error: e.message });
    }
    this.setData({ thinking: false, progress:'' });
    this.scrollEnd();
  },

  async decide(e) {
    const {previewId,thinking} = this.data;
    if (!previewId || thinking) return;
    this.setData({thinking:true,error:''});
    try {
      const result = await app.act('/plan/decision',{body:{previewId,accept:e.currentTarget.dataset.action === 'confirm'}});
      this.setData({messages:this.data.messages.concat({role:'assistant',content:result.reply})});
      await this.loadOpening();
    } catch (err) { this.setData({error:err.message}); }
    finally { this.setData({thinking:false,previewId:''}); this.scrollEnd(); }
  },

  async extract() {
    if (this.data.extracting) return;
    this.setData({ extracting: true, error: '' });
    try {
      app.globalData.draft = await app.call('/journal/extract', { messages: this.data.messages, date: app.globalData.today });
      wx.navigateTo({ url: '/pages/review-confirm/review-confirm' });
    } catch (e) {
      this.setData({ error: e.message });
    }
    this.setData({ extracting: false });
  },

  async toggleTask(e) {
    const { goal, id, status } = e.currentTarget.dataset;
    try {
      await app.act(`/goals/${goal}/tasks/${id}`, { method: 'PATCH', body: { status: status === 'done' ? 'todo' : 'done' } });
      this.loadOpening();
    } catch (err) { L.alertError(err); }
  },
  async toggleHabit(e) {
    const { id, state } = e.currentTarget.dataset;
    const done = state === 'none' ? true : state === 'done' ? false : null;
    try {
      await app.act(`/habits/${id}/log`, { body: { date: app.globalData.today, done } });
      this.loadOpening();
    } catch (err) { L.alertError(err); }
  },

  async lighten() {
    const w = this.data.wrapUp;
    this.setData({ lightening: true });
    try {
      const r = await app.act('/review/lighten', { body: { taskIds: w.lighten.moveTaskIds } });
      this.setData({ wrapUp: { ...w, lighten: null, text: `${w.text.split('要不要')[0]}已把其余 ${r.moved || 0} 项挪到周末。` } });
    } catch (e) { L.alertError(e); }
    this.setData({ lightening: false });
  },
  keep() { this.setData({ 'wrapUp.lighten': null }); },
});
