// 文案与小工具（与 iOS 的 Labels / Reasons 对应）

const MOOD = ['', '很低落', '有点低落', '平静', '不错', '很好'];
const MOOD_COLOR = ['#8e8e93', '#fa5151', '#d97c00', '#8e8e93', '#2a6ff0', '#07c160'];
const CAUSE = { too_hard: '任务太难', no_time: '时间不足', goal_changed: '目标可能变了', other: '原因不单一' };
const HORIZON = { short: '短期', mid: '中期', long: '长期' };
const MEMORY = { fact: '事实', preference: '偏好', pattern: '规律', concern: '困扰' };
const REASONS = ['no_time', 'too_hard', 'unwilling', 'unexpected', 'other'];
const REASON_TEXT = { no_time: '时间不够', too_hard: '太难', unwilling: '不想做', unexpected: '意外情况', other: '其他' };

/** 计划进度：去掉被重新安排的任务 */
function progress(goal, at) {
  const tasks = goal.tasks.filter((t) => !t.rescheduled);
  const total = tasks.length;
  const done = tasks.filter((t) => t.status === 'done').length;
  const due = tasks.filter((t) => t.due <= at).length;
  return { total, done, rate: total ? done / total : 0, expected: total ? due / total : 0 };
}

const pct = (x) => Math.round(x * 100);

/** 最近一次和这个目标有关的复盘 */
function lastMention(goal, journals) {
  return journals.find((j) => j.taskUpdates.some((u) => u.goalId === goal.id) || goal.tasks.some((t) => t.evidence === j.id));
}

function toast(title) {
  wx.showToast({ title, icon: 'none', duration: 2200 });
}

function alertError(e) {
  wx.showModal({ title: '出错了', content: (e && e.message) || String(e), showCancel: false });
}

module.exports = { MOOD, MOOD_COLOR, CAUSE, HORIZON, MEMORY, REASONS, REASON_TEXT, progress, pct, lastMention, toast, alertError };
