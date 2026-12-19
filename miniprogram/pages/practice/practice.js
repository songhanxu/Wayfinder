const SCENARIOS = require('../../utils/scenarios');
const L = require('../../utils/labels');
const app = getApp();

const DIMS = [['条理', 'structure'], ['完整', 'completeness'], ['具体', 'specificity'], ['得体', 'empathy']];

Page({
  data: { s: null, messages: [], input: '', thinking: false, result: null, scoring: false, bottom: 'end' },

  onLoad(q) {
    const s = SCENARIOS.find((x) => x.id === q.id);
    this.setData({ s });
    if (s) wx.setNavigationBarTitle({ title: s.title });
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
    this.setData({ messages, input: '', thinking: true });
    this.scrollEnd();
    try {
      const r = await app.call('/coach/reply', { scenarioId: this.data.s.id, messages });
      this.setData({ messages: messages.concat({ role: 'assistant', content: r.reply }) });
    } catch (e) { L.alertError(e); }
    this.setData({ thinking: false });
    this.scrollEnd();
  },

  async evaluate() {
    const id = this.data.s.id;
    const prev = (app.globalData.state.coach || []).find((c) => c.scenarioId === id);
    this.setData({ scoring: true });
    try {
      const r = await app.act('/coach/evaluate', { body: { scenarioId: id, messages: this.data.messages } });
      const e = r.evaluation;
      const delta = prev ? Math.round((e.overall - prev.evaluation.overall) * 10) / 10 : null;
      this.setData({
        result: {
          ...e,
          delta: delta == null ? '' : `比上次 ${delta >= 0 ? '+' : ''}${delta}`,
          deltaClass: delta > 0 ? 'green' : delta < 0 ? 'red' : '',
          hasPrev: !!prev,
          dims: DIMS.map(([name, k]) => ({ name, v: e.scores[k], pct: e.scores[k] * 10, before: prev ? prev.evaluation.scores[k] * 10 : null })),
        },
      });
      this.scrollEnd();
    } catch (err) { L.alertError(err); }
    this.setData({ scoring: false });
  },

  restart() { this.setData({ messages: [], result: null }); },
});
