// 每日复盘：成长 → 复盘（开场对账）→ 结构化提取（任务、习惯、阻碍原因、事件、情绪、作息）→ 写回成长与记录。

import { memoryCommand } from './memory.ts';
import type { BlockReason, ChatMessage, HabitUpdate, JournalEntry, ReviewOpening, ReviewWrapUp, Task, TaskUpdate } from '../../src/lib/types.ts';
import { addDays, today, diffDays, weekStart, weekday } from '../../src/lib/date.ts';
import { chatJSON } from '../llm.ts';
import { db, save, uid } from '../db.ts';
import { isEnglish } from '../i18n.ts';
import { goalProgress } from './goal.ts';
import { NEGATIVE, POSITIVE, STRESS, STRESS_SOURCES, clamp, countHits, overlap, parseSleep, sentences } from '../text.ts';

/** 近期需要关注的任务：过去 7 天到未来 7 天内未完成的（用户常会提前做） */
function relevantTasks(date: string): (Task & { goalTitle: string })[] {
  const out: (Task & { goalTitle: string })[] = [];
  for (const g of db().goals) {
    if (g.status !== 'active') continue;
    for (const t of g.tasks) {
      const d = diffDays(t.due, date);
      if (t.status === 'todo' && d >= -7 && d <= 7) out.push({ ...t, goalTitle: g.title });
    }
  }
  return out.sort((a, b) => a.due.localeCompare(b.due));
}

const MOOD_LABEL = ['', '很低落', '有点低落', '平静', '不错', '很好'];

const REASONS: BlockReason[] = ['no_time', 'too_hard', 'unwilling', 'unexpected', 'other'];

/** 今天的“对账清单”：今天到期（含逾期未做）的任务、所有习惯今天的状态、落后最多的目标 */
export function reviewOpening(date = today()): ReviewOpening {
  const s = db();
  const tasks: ReviewOpening['tasks'] = [];
  for (const g of s.goals) {
    if (g.status !== 'active') continue;
    for (const t of g.tasks) {
      if (t.rescheduled) continue;
      const d = diffDays(t.due, date);
      if ((t.status === 'todo' && d <= 0 && d >= -3) || (t.status === 'done' && t.doneAt === date)) tasks.push({ ...t, goalTitle: g.title });
    }
  }
  tasks.sort((a, b) => a.due.localeCompare(b.due));
  const habits = s.habits.filter(h => !h.weekdays || h.weekdays.includes(diffDays(date,weekStart(date))+1)).map((h) => {
    const log = h.logs.find((l) => l.date === date);
    return { id: h.id, title: h.title, target: h.target, done: log ? log.done : null };
  });

  let behind: ReviewOpening['behind'];
  const ws = weekStart(date);
  for (const g of s.goals.filter((x) => x.status === 'active')) {
    const due = g.tasks.filter((t) => !t.rescheduled && t.due >= ws && t.due <= date);
    const done = due.filter((t) => t.status === 'done').length;
    const p = goalProgress(g, date);
    if (due.length >= 2 && done / due.length < 0.5 && p.expected - p.rate > 0.1 && (!behind || behind.total - behind.done < due.length - done)) {
      behind = { goalId: g.id, title: g.title, done, total: due.length };
    }
  }

  // 开场仅作界面提示，不根据清单生成追问。
  return { greeting: isEnglish() ? 'How did today go?' : '今天过得怎么样？', tasks, habits, behind };
}

export { companionReply } from './companion.ts';

interface LLMExtract {
  summary: string;
  events: string[];
  mood: number;
  stress: number;
  stressSources: string[];
  sleep?: { bedtime?: string; wake?: string; late: boolean } | null;
  taskUpdates: { taskId: string; status: 'done' | 'skipped'; note: string; reason?: BlockReason }[];
  habitUpdates?: { habitId: string; done: boolean; value?: string; note: string }[];
  memoryCandidates: string[];
  tags: string[];
}

export async function extractJournal(messages: ChatMessage[], date = today(), rulesOnly = false): Promise<Omit<JournalEntry, 'id'>> {
  const tasks = relevantTasks(date);
  const userText = messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
  const fallback = ruleExtract(messages, userText, date, tasks);
  if (rulesOnly) return fallback;

  const llm = await chatJSON<LLMExtract>(
    `你负责把用户的每日对话整理成结构化日记。只能依据用户明确说过的内容，不要推测或编造。
- summary：用第二人称写 1-2 句今天的概况。
- events：今天发生的重要事件，2-5 条，每条一句话。
- mood：1-5（1 很低落，3 平静，5 很好）；stress：1-5。
- stressSources：从「工作、人际、学习、健康、家庭、财务」中选择。
- sleep：用户提到的入睡/起床时间（HH:mm），late 表示是否晚于 23:30 入睡；没提到则为 null。
- taskUpdates：只有当用户明确提到某个任务完成或没做时才输出，taskId 必须来自给定列表；status 为 done 或 skipped。
  没做（skipped）时给出 reason：no_time 时间不够（加班、太忙、太累）/ too_hard 太难（不会、卡住）/ unwilling 不想做（没心情、提不起劲）/ unexpected 意外情况（生病、临时有事）/ other。
- habitUpdates：只有当用户明确提到某个习惯今天做到或没做到时才输出（如果用户只是要求新建/添加这个习惯而没说今天做没做到，不要输出），habitId 必须来自给定列表。
  done 按习惯的标准判断：用户说做了（例如“通勤路上听了英语”）就是 true；没做或没达到标准（例如目标 7:00 起床，实际 7:50 起）才是 false。
  value 只填可量化的实际情况，例如时间“07:50”、时长“20分钟”、数量“30个”，最多 8 个字；没有就省略，不要把原句放进来。
- memoryCandidates：值得长期记住的关于用户的信息（偏好、困扰、规律），0-3 条，没有就给空数组。
- tags：2-4 个关键词。`,
    `日期：${date}\n候选任务：\n${tasks.map((t) => `${t.id} | ${t.title} | 目标：${t.goalTitle} | 截止 ${t.due}`).join('\n') || '无'}\n候选习惯：\n${db().habits.map((h) => `${h.id} | ${h.title} | 标准：${h.target || '完成即可'}`).join('\n') || '无'}\n\n对话：\n${messages.filter(m=>m.role!=='user'||!memoryCommand(m.content)).map((m) => `${m.role === 'user' ? '用户' : 'AI'}：${m.content}`).join('\n')}`,
  );
  if (!llm) return fallback;

  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const taskUpdates: TaskUpdate[] = (llm.taskUpdates || [])
    .filter((u) => taskMap.has(u.taskId))
    .map((u) => {
      const skipped = u.status === 'skipped';
      return {
        taskId: u.taskId,
        goalId: taskMap.get(u.taskId)!.goalId,
        status: skipped ? 'skipped' : 'done',
        note: String(u.note || '').slice(0, 120),
        ...(skipped ? { reason: REASONS.includes(u.reason as BlockReason) ? u.reason : guessReason(u.note || userText) } : {}),
      };
    });
  const habitIds = new Set(db().habits.map((h) => h.id));
  const habitUpdates: HabitUpdate[] = (llm.habitUpdates || [])
    .filter((u) => habitIds.has(u.habitId))
    .map((u) => ({ habitId: u.habitId, done: Boolean(u.done), value: cleanValue(u.value), note: String(u.note || '').slice(0, 120) }));
  const mood = clamp(Math.round(Number(llm.mood) || 3), 1, 5);
  return {
    date,
    messages,
    summary: llm.summary || fallback.summary,
    events: llm.events?.length ? llm.events : fallback.events,
    mood,
    moodLabel: MOOD_LABEL[mood],
    stress: clamp(Math.round(Number(llm.stress) || 2), 1, 5),
    stressSources: llm.stressSources || [],
    sleep: normalizeSleep(llm.sleep) || fallback.sleep,
    taskUpdates,
    habitUpdates,
    memoryCandidates: llm.memoryCandidates || [],
    tags: llm.tags || fallback.tags,
  };
}

/** 习惯的实际值只保留短的量化信息（时间、时长、数量），其余丢弃 */
function cleanValue(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  const time = t.match(/^(\d{1,2})[:：](\d{2})$/);
  if (time) return `${time[1].padStart(2, '0')}:${time[2]}`;
  return t.length <= 8 && /\d/.test(t) ? t : undefined;
}

/** 没有大模型时，按关键词粗略判断没做的原因 */
function guessReason(text: string): BlockReason {
  if (/生病|发烧|感冒|临时|突发|出差|家里有事|意外/.test(text)) return 'unexpected';
  if (/不会|太难|卡住|看不懂|做不出/.test(text)) return 'too_hard';
  if (/不想|没心情|提不起劲|懒|拖延/.test(text)) return 'unwilling';
  if (/加班|太忙|没时间|开会|太累|来不及|赶/.test(text)) return 'no_time';
  return 'other';
}

/** 大模型偶尔会用 wakeTime 等别名，这里统一成 { bedtime, wake, late } */
function normalizeSleep(v: unknown): JournalEntry['sleep'] {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const hhmm = (x: unknown) => (typeof x === 'string' && /^\d{1,2}:\d{2}$/.test(x) ? x.padStart(5, '0') : undefined);
  const bedtime = hhmm(o.bedtime ?? o.bedTime ?? o.sleep);
  const wake = hhmm(o.wake ?? o.wakeTime ?? o.wakeup);
  if (!bedtime && !wake) return undefined;
  return { bedtime, wake, late: Boolean(o.late) };
}

function ruleExtract(messages: ChatMessage[], userText: string, date: string, tasks: (Task & { goalTitle: string })[]): Omit<JournalEntry, 'id'> {
  const pos = countHits(userText, POSITIVE);
  const neg = countHits(userText, NEGATIVE);
  const stressHits = countHits(userText, STRESS);
  const mood = clamp(3 + Math.sign(pos - neg) + (pos - neg >= 3 ? 1 : 0) + (neg - pos >= 3 ? -1 : 0), 1, 5);
  const stress = clamp(1 + stressHits + (neg > 1 ? 1 : 0), 1, 5);
  const stressSources = stress >= 3 ? Object.entries(STRESS_SOURCES).filter(([, ws]) => countHits(userText, ws) > 0).map(([k]) => k).slice(0, 3) : [];

  const taskUpdates: TaskUpdate[] = [];
  for (const s of sentences(userText)) {
    const doneVerb = /完成|做完|做了|搞定|刷了|学了|看完|练了|练习了|写完|投了|背了|跑了|写了|听了|读了|复习了|整理了|改完/.test(s);
    const skipVerb = /没(有)?(学|做|完成|写|练|看|跑|去)|来不及|放弃|没心情|鸽了/.test(s);
    if (!doneVerb && !skipVerb) continue;
    let best: (typeof tasks)[number] | undefined;
    let bestScore = 1;
    for (const t of tasks) {
      const g = db().goals.find((x) => x.id === t.goalId);
      const kw = (g?.keywords || []).filter((k) => s.includes(k) && t.title.includes(k)).length;
      const score = overlap(t.title, s) + kw * 2;
      if (score > bestScore) [best, bestScore] = [t, score];
    }
    if (best && !taskUpdates.some((u) => u.taskId === best!.id)) {
      taskUpdates.push({ taskId: best.id, goalId: best.goalId, status: skipVerb ? 'skipped' : 'done', note: s });
    }
  }

  const events = sentences(userText)
    .filter((s) => !/^(嗯|好|是的|对)/.test(s))
    .slice(0, 4);
  const sleep = parseSleep(userText);
  for (const u of taskUpdates) if (u.status === 'skipped') u.reason = guessReason(u.note);
  const tags = [...stressSources, ...(taskUpdates.length ? ['目标进展'] : []), ...(sleep?.late ? ['晚睡'] : [])];
  const memoryCandidates: string[] = [];
  const habitual = sentences(userText).find((s) => /总是|每次|一直|经常|老是/.test(s));
  if (habitual) memoryCandidates.push(habitual);

  return {
    date,
    messages,
    summary: events.length ? `你今天${neg > pos ? '过得有些辛苦' : '整体还算平稳'}：${events[0]}。` : '今天的简短记录。',
    events,
    mood,
    moodLabel: MOOD_LABEL[mood],
    stress,
    stressSources,
    sleep,
    taskUpdates,
    habitUpdates: [],
    memoryCandidates,
    tags: tags.length ? tags : ['日常'],
  };
}

/** 保存日记时，把识别到的任务进展、没做的原因和习惯打卡写回成长 */
export function applyJournal(entry: JournalEntry) {
  const s = db();
  for (const u of entry.taskUpdates) {
    const t = s.goals.find((g) => g.id === u.goalId)?.tasks.find((x) => x.id === u.taskId);
    if (!t || t.status === 'done') continue;
    t.status = u.status;
    t.evidence = entry.id;
    if (u.status === 'done') {
      t.doneAt = entry.date;
      t.reason = undefined;
      t.reasonNote = undefined;
    } else {
      t.reason = u.reason || 'other';
      t.reasonNote = u.note;
    }
  }
  for (const u of entry.habitUpdates || []) {
    const h = s.habits.find((x) => x.id === u.habitId);
    if (!h) continue;
    // 当天手动打过卡的，以手动为准
    if (h.logs.some((l) => l.date === entry.date && l.source !== 'journal')) continue;
    h.logs = h.logs.filter((l) => l.date !== entry.date);
    h.logs.push({ date: entry.date, done: u.done, value: u.value, note: u.note, source: 'journal', journalId: entry.id });
    h.logs.sort((a, b) => a.date.localeCompare(b.date));
  }
}

/** 复盘结束后的一句小结：今天完成多少、本周还剩多少、明天要不要减量 */
export function reviewWrapUp(date = today()): ReviewWrapUp {
  const s = db();
  const ws = weekStart(date);
  const we = addDays(ws, 6);
  const tasks = s.goals.filter((g) => g.status === 'active').flatMap((g) => g.tasks.filter((t) => !t.rescheduled && t.due >= ws && t.due <= we));
  const weekDone = tasks.filter((t) => t.status === 'done').length;
  const todays = tasks.filter((t) => t.due === date);
  const todayDone = todays.filter((t) => t.status === 'done').length;
  const left = tasks.filter((t) => t.status === 'todo' && t.due >= date).length;
  const parts: string[] = [];
  if (todays.length) parts.push(`今天完成 ${todayDone}/${todays.length}`);
  parts.push(left ? `本周还剩 ${left} 项` : '本周的安排都完成了');

  // 明天是不是通常很忙：过去 4 周同一天的平均压力
  const tomorrow = addDays(date, 1);
  const wd = new Date(tomorrow + 'T12:00:00').getDay();
  const same = s.journals.filter((j) => s.profile.permissions.useJournal && diffDays(date, j.date) < 28 && new Date(j.date + 'T12:00:00').getDay() === wd);
  const busy = same.length >= 2 && same.filter((j) => j.stress >= 4).length / same.length >= 0.5;
  const tomorrowTasks = tasks.filter((t) => t.due === tomorrow && t.status === 'todo');
  let tip = '';
  let lighten: ReviewWrapUp['lighten'];
  if (busy && tomorrowTasks.length >= 2) {
    const keep = [...tomorrowTasks].sort((a, b) => a.estimateHours - b.estimateHours)[0];
    tip = `明天是${weekday(tomorrow)}，你通常比较忙，要不要只留「${keep.title}」一项，其余挪到周末？`;
    lighten = { keepTaskId: keep.id, moveTaskIds: tomorrowTasks.filter((t) => t !== keep).map((t) => t.id) };
  } else if (tomorrowTasks.length) tip = `明天的安排是「${tomorrowTasks[0].title}」${tomorrowTasks.length > 1 ? ` 等 ${tomorrowTasks.length} 项` : ''}。`;
  return { text: `${parts.join('，')}。${tip}`, weekDone, weekTotal: tasks.length, lighten };
}

/** 采纳小结里的建议：把明天的其余任务挪到本周末（不超过截止日） */
export function lightenTomorrow(taskIds: string[], date = today()) {
  const s = db();
  const tomorrow = addDays(date, 1);
  const d = new Date(tomorrow + 'T12:00:00').getDay();
  const saturday = addDays(tomorrow, d === 0 ? 6 : 6 - d);
  let moved = 0;
  for (const g of s.goals) {
    for (const t of g.tasks) {
      if (!taskIds.includes(t.id) || t.status !== 'todo' || t.due !== tomorrow) continue;
      const to = saturday <= g.deadline ? saturday : g.deadline;
      if (to === t.due) continue;
      t.due = to;
      moved++;
    }
    g.tasks.sort((a, b) => a.due.localeCompare(b.due));
  }
  return { moved };
}

/** 用户在成长里改了 AI 判断的原因 */
export function setTaskReason(goalId: string, taskId: string, reason: BlockReason) {
  const t = db().goals.find((g) => g.id === goalId)?.tasks.find((x) => x.id === taskId);
  if (!t) throw new Error('任务不存在');
  if (!REASONS.includes(reason)) throw new Error('原因无效');
  t.reason = reason;
  return t;
}


export function newJournalId() {
  return uid('j_');
}
