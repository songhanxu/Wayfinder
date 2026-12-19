const D = require('../../utils/date');
const L = require('../../utils/labels');
const app = getApp();

Page({
  data: { e: null },
  onLoad(q) {
    const s = app.globalData.state;
    const j = s && s.journals.find((x) => x.id === q.id);
    if (!j) return;
    wx.setNavigationBarTitle({ title: `${D.label(j.date)} ${D.weekday(j.date)}` });
    this.setData({
      e: {
        ...j,
        moodText: L.MOOD[j.mood],
        stressText: `${j.stress}/5${j.stressSources.length ? ' · ' + j.stressSources.join('、') : ''}`,
        bedtime: j.sleep && j.sleep.bedtime,
        updates: j.taskUpdates.map((u) => ({ id: u.taskId, text: u.status === 'done' ? '完成了一项任务' : `没做（${L.REASON_TEXT[u.reason || 'other'] || '其他'}）`, note: u.note })),
        habits: (j.habitUpdates || []).map((u) => ({ id: u.habitId, text: `${u.done ? '做到了' : '没做到'}${u.value ? `（${u.value}）` : ''}` })),
      },
    });
  },
});
