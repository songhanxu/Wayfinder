const D = require('../../utils/date');
const L = require('../../utils/labels');
const T = require('../../utils/tasks');
const app = getApp();

Page({
  ...T.actions,
  data: { ready: false, splash: true, vm: null },

  onLoad() {
    // 从欢迎页、连接页回来时已经启动过，不再播开屏
    if (app.globalData.booted && app.globalData.state) {
      this.setData({ ready: true, splash: false });
      this.route();
      this.render();
      return;
    }
    wx.hideTabBar({ animation: false });
    app.boot().then(() => {
      this.setData({ ready: true });
      this.render();
    });
  },

  onShow() {
    if (app.globalData.booted && !this.data.splash) app.refresh().then(() => { this.route(); this.render(); });
  },

  async onPullDownRefresh() {
    await app.boot();
    this.render();
    wx.stopPullDownRefresh();
  },

  /** 新用户去欢迎页，连不上去连接页 */
  route() {
    const g = app.globalData;
    if (g.error) {
      if (!g.state) wx.reLaunch({ url: '/pages/connect/connect' });
      return;
    }
    const s = g.state;
    // 首次使用先同意隐私政策与用户协议
    if (g.account && g.account.privacyAccepted === false) return wx.reLaunch({ url: '/pages/privacy/privacy' });
    if (s && !s.profile.name && !s.goals.length && !s.journals.length) wx.reLaunch({ url: '/pages/welcome/welcome' });
  },

  onSplashDone() {
    wx.showTabBar({ animation: false });
    this.setData({ splash: false });
    this.route();
  },

  render() {
    const { state: s, today, llm, demo } = app.globalData;
    if (!s) return;
    const active = s.goals.filter((g) => g.status === 'active');
    const fallback = active.find((g) => g.horizon !== 'long' && g.tasks.length) || active[0];
    const ws = D.weekStart(today);
    const we = D.addDays(ws, 6);
    const all = [];
    active.forEach((g) => g.tasks.forEach((t) => {
      if (!t.rescheduled) all.push(T.taskVM(t, g.title, today));
    }));
    all.sort((a, b) => a.due.localeCompare(b.due));
    const tasks = all.filter(t=>t.due>=ws && t.due<=we);
    const open = all.filter((t) => t.status === 'todo');
    const next = open.find((t) => t.due <= today) || open[0] || null;
    const focus = active.find(g=>next && g.id===next.goalId) || fallback;
    const multi = active.length > 1;
    const left = focus ? D.diff(focus.deadline, today) : 0;

    const days7 = Array.from({ length: 7 }, (_, i) => D.addDays(today, i - 6));
    const habits = s.habits.filter(h=>!h.weekdays || h.weekdays.includes(D.diff(today,ws)+1)).map((h) => {
      const log = h.logs.find((l) => l.date === today);
      return {
        id: h.id, title: h.title, cue: h.cue,
        state: !log ? 'none' : log.done ? 'done' : 'miss',
        dots: days7.map((d) => { const l = h.logs.find((x) => x.date === d); return !l ? '' : l.done ? 'ok' : 'no'; }),
      };
    });

    const insights = s.insights.filter((i) => i.status === 'new').slice(0, 5).map((i) => ({
      ...i,
      color: i.severity === 'alert' ? 'var(--red)' : i.severity === 'warn' ? 'var(--amber)' : 'var(--link)',
      when: D.relative((i.updatedAt || i.createdAt).slice(0, 10), today),
      open: false,
    }));

    this.setData({
      vm: {
        dateText: `${D.label(today)} ${D.weekday(today)}`,
        hello: `${D.greeting()}，${s.profile.name || '朋友'}`,
        offline: !llm.enabled,
        demo,
        hasGoals: active.length > 0,
        focus: focus ? {
          id: focus.id, title: focus.title,
          head: left > 0 ? `距离${focus.deadlineType === 'fixed' ? '考试' : '截止'}还有 ${left} 天` : left === 0 ? '就是今天' : '已经过了截止日',
        } : null,
        weekText: tasks.length ? `完成 ${tasks.filter((t) => t.status === 'done').length}/${tasks.length} 项` : '本周没有安排',
        allDone: !next && tasks.length > 0 && tasks.every(t=>t.status==='done'),
        canSplit: !!(next && next.estimateHours >= 0.5 && (focus.deadlineType!=='fixed' || focus.deadline>=today)),
        next: next && { ...next, tip: next.due <= today ? '今天先做这一件' : `下一件 · ${D.label(next.due)}`, meta: `${next.estimateHours} 小时${multi ? ` · ${next.goalTitle}` : ''}` },
        rest: all.filter(t=>(!next || t.id!==next.id) && t.due<=we && (t.due>=ws || t.status==='todo')),
        multi,
        showPrompt: s.goals.length > 0 && !s.journals.some((j) => j.date === today),
        insights,
        habits,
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

  /** 三态：未记录 → 做到了 → 没做到 → 未记录 */
  split() {
    const t = this.data.vm.next;
    this.run(()=>app.act('/goals/'+t.goalId+'/tasks/'+t.id+'/split',{body:{hours:t.estimateHours}}));
  },

  toggleHabit(e) {
    const { id, state } = e.currentTarget.dataset;
    const done = state === 'none' ? true : state === 'done' ? false : null;
    this.run(() => app.act(`/habits/${id}/log`, { body: { date: app.globalData.today, done } }));
  },

  toggleEvidence(e) {
    const i = e.currentTarget.dataset.index;
    this.setData({ [`vm.insights[${i}].open`]: !this.data.vm.insights[i].open });
  },

  dismiss(e) {
    this.run(() => app.act(`/insights/${e.currentTarget.dataset.id}`, { method: 'PATCH', body: { status: 'dismissed' } }));
  },

  doInsight(e) {
    const { type, target } = e.currentTarget.dataset;
    if ((type === 'replan' || type === 'report') && target) wx.navigateTo({ url: `/pages/goal/goal?id=${target}` });
    else if (type === 'habit_redesign' && target) wx.navigateTo({ url: `/pages/habit/habit?id=${target}` });
    else wx.switchTab({ url: '/pages/review/review' });
  },

  openGoal() {
    wx.navigateTo({ url: `/pages/goal/goal?id=${this.data.vm.focus.id}` });
  },
  openHabit(e) {
    wx.navigateTo({ url: `/pages/habit/habit?id=${e.currentTarget.dataset.id}` });
  },
  toReview() {
    wx.switchTab({ url: '/pages/review/review' });
  },
  toGoals() {
    wx.switchTab({ url: '/pages/goals/goals' });
  },
  exitDemo() {
    this.run(() => app.act('/demo/exit'));
  },
});
