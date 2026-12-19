// 任务行：展示字段和交互（今日、目标详情共用）
const D = require('./date');
const L = require('./labels');

function taskVM(t, goalTitle, today) {
  const late = t.status === 'todo' && t.due < today;
  return {
    ...t,
    goalTitle,
    late,
    history: !!t.rescheduled,
    dueText: late ? `已过期 · ${D.relative(t.due, today)}` : D.relative(t.due, today),
    statusText: t.dropped ? '已移出计划' : t.rescheduled ? '已重新安排' : t.status === 'skipped' ? '已跳过' : '',
    reasonText: t.reason && t.status !== 'done' ? L.REASON_TEXT[t.reason] || '其他' : '',
  };
}

/** 混入页面的方法：页面需要实现 run(fn) */
const actions = {
  toggleTask(e) {
    const { goal, id, status, history } = e.currentTarget.dataset;
    if (history) return;
    this.run(() => getApp().act(`/goals/${goal}/tasks/${id}`, { method: 'PATCH', body: { status: status === 'done' ? 'todo' : 'done' } }));
  },
  taskMenu(e) {
    const { goal, id, status, history } = e.currentTarget.dataset;
    if (history || status !== 'todo') return;
    wx.showActionSheet({
      itemList: ['这次跳过'],
      success: () => this.run(() => getApp().act(`/goals/${goal}/tasks/${id}`, { method: 'PATCH', body: { status: 'skipped' } })),
    });
  },
  changeReason(e) {
    const { goal, id } = e.currentTarget.dataset;
    wx.showActionSheet({
      itemList: L.REASONS.map((k) => L.REASON_TEXT[k]),
      success: (r) => this.run(() => getApp().act(`/goals/${goal}/tasks/${id}/reason`, { body: { reason: L.REASONS[r.tapIndex] } })),
    });
  },
};

module.exports = { taskVM, actions };
