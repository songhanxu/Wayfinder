// 每日复盘：成长 → 复盘（开场对账）→ 结构化提取（任务、习惯、阻碍原因、事件、情绪、作息）→ 写回成长与记录。

import type { BlockReason, ChatMessage, Goal, Habit, HabitUpdate, JournalEntry, ReviewOpening, ReviewWrapUp, Task, TaskUpdate } from '../../src/lib/types.ts';
import { addDays, today, diffDays, weekStart, weekday } from '../../src/lib/date.ts';
import { canChat, chatJSON, llmInfo } from '../llm.ts';
import { db, save, uid, userContext } from '../db.ts';
import { goalProgress, looksFixed, planGoal } from './goal.ts';
import { applyPlanOps, planText, rulePlanOps, undoPlan, type PlanOp } from './replan.ts';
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
  const habits = s.habits.map((h) => {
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

  // 一次最多主动问两件事：一项待做任务、一个还没打卡的习惯；否则提落后的目标
  const pendingTask = tasks.find((t) => t.status === 'todo');
  const pendingHabit = habits.find((h) => h.done === null);
  const asks: string[] = [];
  if (pendingTask) asks.push(`今天计划了「${pendingTask.title}」，做了吗？`);
  if (pendingHabit) asks.push(`「${pendingHabit.title}」今天做到了吗？`);
  if (!asks.length && behind) asks.push(`这周「${behind.title}」完成了 ${behind.done}/${behind.total}，是这几天比较忙吗？`);
  const greeting = asks.length ? `今天过得怎么样？${asks.slice(0, 2).join('还有，')}` : '今天过得怎么样？可以随便说说，发生了什么、心情如何都行。';
  return { greeting, tasks, habits, behind };
}

function checklistText(o: ReviewOpening): string {
  const t = o.tasks.map((x) => `[${x.id}]「${x.title}」(${x.goalTitle}，${x.status === 'done' ? '已完成' : x.due < today() ? '逾期未做' : '今天'})`).join('；');
  const h = o.habits.map((x) => `[${x.id}]「${x.title}」(${x.done === null ? '未打卡' : x.done ? '做到了' : '没做到'})`).join('；');
  return `今天的任务：${t || '无'}\n今天的习惯：${h || '无'}${o.behind ? `\n本周落后：「${o.behind.title}」完成 ${o.behind.done}/${o.behind.total}` : ''}`;
}

// ---------------- 对话中创建目标与习惯 ----------------

const CREATE_VERB = /(?:新建|创建|建立|添加|新增|新加|设定|制定|养成|培养|(?:帮我|我想|我要|再|先)(?:建|加|定|设|立)|(?:建|加|定|设|立)(?:个|一个|一项|一条))/;
const CREATE_INTENT = new RegExp(`${CREATE_VERB.source}[^。！？\\n]{0,40}(?:习惯|目标|计划|flag)|(?:习惯|目标)[^，。！？\\n]{0,10}(?:新建|创建|建立|添加|设定)`, 'i');
const META_QUESTION = /(?:怎么|如何|为什么|为啥|凭什么|刚刚|刚才|之前|是不是|有没有|能不能|可以吗).{0,16}(?:建|创建|添加|新增|新加|设定|拆|生成)|(?:建|创建|拆)的[吗呢呀？?]*$/;
const ASK_FOLLOWUP = /(?:什么具体的?习惯|什么具体的?目标|想达成什么|什么时候前?完成|计划用多久|打算定在|时间定在|什么目标或成果|截止日期|截止时间|几点起床|几点入睡|几点睡|每次坚持多久|抽出几个?小时|准备几周|准备几个月)/;

interface CreationFlow {
  active: boolean;
  kind?: 'habit' | 'goal';
  userMessages: string[];
  text: string;
}

// 只沿相邻的“创建请求 → 追问 → 补充”回溯。助手的提问本身不能启动创建。
function activeCreationFlow(messages: ChatMessage[], date: string): CreationFlow {
  const last = messages.at(-1)?.content.trim() ?? '';
  const inactive = { active: false, userMessages: [last], text: last };
  const userMessages: string[] = [];
  for (let i = messages.length - 1; i >= 0 && userMessages.length < 4; i -= 2) {
    const message = messages[i];
    if (message.role !== 'user') break;
    const text = message.content.trim();
    if (!text || (META_QUESTION.test(text) && !/帮我|替我/.test(text)) || /取消|算了|先不|别建|不要建|不想|换个话题/.test(text)) break;
    userMessages.unshift(text);
    const action = requestedAction(text);
    if (action === 'create_habit' || action === 'create_goal') {
      const kind = action === 'create_habit' ? 'habit' : 'goal';
      return { active: true, kind, userMessages, text: userMessages.join('\n') };
    }
    const prev = messages[i - 1];
    if (prev?.role !== 'assistant' || !ASK_FOLLOWUP.test(prev.content)) break;
    if (/[?？]|吗[呀啊呢]?|为什么|怎么|什么|是谁|今天|刚才|昨天|聊聊/.test(text)) break;
    // 对明确的时间追问，只有时间、频率或数量才能延续流程。
    const asksTopic = /什么具体|想达成什么|什么目标或成果/.test(prev.content);
    if (action || /聊|只是|不用|不要|不需要|刚刚|刚才|换个|看了|做了|去了|说了|觉得|心情|你好/.test(text)) break;
    if (asksTopic) {
      if (!/^(?:目标|习惯|我想|我要|考|通过|减|跑|读|每天|每晚|早起|早睡|学习|完成|提高|坚持)/.test(text)) break;
    } else if (!parseDeadline(text, date) && !parseWeeklyHours(text)
        && !/^(?:每天|每晚|早上|晚上|睡前|饭后|下班后|上午|下午|中午|大概|就|定在)*(?:\d+|[一二两三四五六七八九十半]+)\s*(?:点|[:：]\d|分钟|小时|页|公里)/.test(text)) break;
  }
  return inactive;
}

function cleanHabitTitle(raw: string): string {
  return raw
    .trim()
    .replace(/^(?:请|麻烦)?(?:帮我|替我|给我|我想|我要|准备|打算)?(?:新建|创建|建立|添加|新增|设定|养成|培养)(?:一个|一项|一条|个)?(?:新|好|日常)?习惯[：:，,\s]*/g, '')
    .replace(/^(?:请|麻烦)?(?:帮我|替我|给我|我想|我要|准备|打算)(?:建|加|定|设|立)(?:一个|一项|一条|个)?/g, '')
    .replace(/^(?:新建|创建|添加|新增|(?:建|加|定|设|立)(?:一个|一项|一条|个))(?:新|好|日常)?/g, '')
    .replace(/(?:的)?(?:新|好|日常)?习惯[吧呀啦呢。！？!?.]*$/g, '')
    .replace(/^[：:，,\s“"「]+|[”"」\s。！？!?.]+$/g, '')
    .trim();
}

function cleanGoalTitle(raw: string): string {
  return raw
    .trim()
    .replace(/^(?:嗯+|呃+|额+|哎+|那个|对了|就是|然后|那|好吧|行吧)[，,、\s]*/g, '')
    .replace(/^(?:请|麻烦)?(?:帮我|替我|给我|我想|我要|准备|打算)?(?:新建|创建|建立|添加|新增|新加|设定|制定|建|加|定|设|立)(?:一个|一项|一条|个)?(?:新)?(?:目标|计划|flag)(?:就是|是|为)?[：:，,\s]*/gi, '')
    .replace(/^(?:请|麻烦)?(?:帮我|替我|给我|我想|我要|准备|打算)(?:新建|创建|建立|添加|新增|新加|设定|制定|建|加|定|设|立)(?:一个|一项|一条|个)?/g, '')
    .replace(/^(?:新建|创建|添加|新增|新加|(?:建|加|定|设|立)(?:一个|一项|一条|个))/g, '')
    .replace(/(?:的)?(?:新)?(?:目标|计划|flag)[吧呀啦呢。！？!?.]*$/gi, '')
    .replace(/^[：:，,\s“"「]+|[”"」\s。！？!?.吧呀啦呢]+$/g, '')
    .trim();
}

/** 判断习惯是否缺失关键信息（具体做什么、作息时间点、或过宽泛动作的具体标准） */
function isVagueHabit(title: string, fullText: string): 'empty' | 'need_time' | 'need_detail' | false {
  const t = cleanHabitTitle(title);
  if (!t || t.length < 2 || /^(习惯|新习惯|好习惯|日常习惯|打卡|一个|这件事)$/.test(t)) return 'empty';
  const combined = `${t} ${fullText}`;
  if (/^(每天|天天|按时|坚持)?(早起|起床|早睡|睡觉|入睡|作息)$/.test(t) && !/(\d{1,2}|[一二三四五六七八九十]{1,2})\s*(点|[:：]\d{2}|时)/.test(combined)) {
    return 'need_time';
  }
  if (/^(每天|天天|坚持)?(运动|健身|锻炼|学习|看书|读书|阅读)$/.test(t) && !/(\d+|[一二两三四五六七八九十半]+)\s*(分钟|小时|页|篇|章|节|个|次|公里|km|组)|早上|中午|晚上|睡前|起床后|饭后|通勤|下班/i.test(combined)) {
    return 'need_detail';
  }
  return false;
}

/** 判断目标是否缺失具体目标内容 */
function isVagueGoal(title: string, fullText: string): boolean {
  const t = cleanGoalTitle(title);
  if (!t || t.length < 2 || /^(目标|新目标|计划|一个|这件事|flag)$/i.test(t)) return true;
  const withoutTime = t
    .replace(/(\d+|[一二两三四五六七八九十半]+)\s*个?\s*(周|星期|礼拜|月|天|年)(内|后|里)?|半年|一年|年底前?/g, '')
    .replace(/每周[^\d一二两三四五六七八九十]{0,4}(\d+|[一二两三四五六七八九十]+)\s*个?\s*小时/g, '')
    .trim();
  if (!withoutTime || withoutTime.length < 2) return true;
  if (/^(学习|学英语|英语|减肥|减脂|健身|运动|读书|看书|阅读|存钱|攒钱|理财|提升|进步)$/.test(withoutTime)) {
    const hasSpecific = /(\d+|[一二两三四五六七八九十百千万]+)\s*(分|斤|公斤|kg|本|篇|万|元|块|道|个|次|km|公里)|雅思|托福|四级|六级|考研|考公|法考|CPA|PMP|N1|N2|驾照|马拉松|半马|全马|《.+》|offer|作品|项目|文章|笔记/i.test(`${t} ${fullText}`);
    if (!hasSpecific) return true;
  }
  return false;
}

const CN_NUM: Record<string, number> = { 半: 0.5, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12 };
function toNum(s: string): number {
  if (CN_NUM[s] !== undefined) return CN_NUM[s];
  if (/^十[一二三四五六七八九]$/.test(s)) return 10 + (CN_NUM[s[1]] || 0);
  if (/^[二三四五六七八九]十$/.test(s)) return (CN_NUM[s[0]] || 0) * 10;
  return Number(s);
}

/** 从用户消息中解析目标的截止日期/周期；如果用户根本没提任何期限，返回 null */
function parseDeadline(fullText: string, baseDate: string, llmDeadline?: string, llmWeeks?: number): string | null {
  const ymd = fullText.match(/(20\d{2})[-年/.](\d{1,2})[-月/.](\d{1,2})/);
  if (ymd) {
    const d = `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
    if (d > baseDate) return d;
  }
  const nextYearM = fullText.match(/明年\s*(\d{1,2}|[一二三四五六七八九十]{1,2})\s*月/);
  if (nextYearM) {
    const m = clamp(Math.round(toNum(nextYearM[1]) || 1), 1, 12);
    return `${Number(baseDate.slice(0, 4)) + 1}-${String(m).padStart(2, '0')}-28`;
  }
  const md = fullText.match(/(?<!\d)(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/);
  if (md) {
    const y = Number(baseDate.slice(0, 4));
    let d = `${y}-${md[1].padStart(2, '0')}-${md[2].padStart(2, '0')}`;
    if (d <= baseDate) d = `${y + 1}-${md[1].padStart(2, '0')}-${md[2].padStart(2, '0')}`;
    return d;
  }
  const mEnd = fullText.match(/(?<!\d)(\d{1,2}|[一二三四五六七八九十]{1,2})\s*月\s*(?:底|末|前|份)/);
  if (mEnd) {
    const m = clamp(Math.round(toNum(mEnd[1]) || 1), 1, 12);
    const y = Number(baseDate.slice(0, 4));
    let d = `${y}-${String(m).padStart(2, '0')}-28`;
    if (d <= baseDate) d = `${y + 1}-${String(m).padStart(2, '0')}-28`;
    return d;
  }
  if (/年底|今年底|今年年底/.test(fullText)) {
    const y = Number(baseDate.slice(0, 4));
    const endOfYear = `${y}-12-31`;
    return diffDays(endOfYear, baseDate) >= 7 ? endOfYear : `${y + 1}-12-31`;
  }
  if (/半年/.test(fullText)) return addDays(baseDate, 182);
  if (/一年/.test(fullText)) return addDays(baseDate, 365);
  if (/下个月/.test(fullText)) return addDays(baseDate, 30);
  if (/月底|本月底|这个月底/.test(fullText)) return addDays(baseDate, 30);

  const wk = fullText.match(/(\d+(?:\.\d+)?|[一二两三四五六七八九十]+)\s*个?\s*(?:周|星期|礼拜)/);
  if (wk) {
    const n = toNum(wk[1]);
    if (n > 0) return addDays(baseDate, Math.max(7, Math.round(n * 7)));
  }
  const mo = fullText.match(/(\d+(?:\.\d+)?|[一二两三四五六七八九十半]+)\s*个\s*月|(\d+(?:\.\d+)?|[一二两三四五六七八九十半]+)\s*月(?:内|后|左右)/);
  if (mo) {
    const n = toNum(mo[1] || mo[2]);
    if (n > 0) return addDays(baseDate, Math.max(7, Math.round(n * 30)));
  }
  const dy = fullText.match(/(\d+|[一二两三四五六七八九十百]+)\s*天/);
  if (dy) {
    const n = toNum(dy[1]);
    if (n > 0) return addDays(baseDate, Math.max(7, Math.round(n)));
  }
  const yr = fullText.match(/(\d+(?:\.\d+)?|[一二两三四五六七八九十半]+)\s*年/);
  if (yr) {
    const n = toNum(yr[1]);
    if (n > 0) return addDays(baseDate, Math.max(30, Math.round(n * 365)));
  }
  if (/(?:周|星期|礼拜|月|天|年|季|底|号|日|春|夏|秋|冬)/.test(fullText)) {
    if (llmDeadline && /^\d{4}-\d{2}-\d{2}$/.test(llmDeadline) && llmDeadline > baseDate) return llmDeadline;
    if (typeof llmWeeks === 'number' && llmWeeks > 0) return addDays(baseDate, Math.max(7, Math.round(llmWeeks * 7)));
  }
  return null;
}

function parseWeeklyHours(fullText: string, llmHours?: number): number | undefined {
  const m = fullText.match(/每周[^\d一二两三四五六七八九十]{0,6}(\d+(?:\.\d+)?|[一二两三四五六七八九十]+)\s*个?\s*小时/);
  if (m) {
    const n = toNum(m[1]);
    if (n > 0) return clamp(n, 1, 40);
  }
  const d = fullText.match(/每天[^\d一二两三四五六七八九十]{0,6}(\d+(?:\.\d+)?|[一二两三四五六七八九十半]+)\s*个?\s*小时/);
  if (d) {
    const n = toNum(d[1]);
    if (n > 0) return clamp(Math.round(n * 7), 1, 40);
  }
  if (typeof llmHours === 'number' && llmHours > 0 && /小时|h/i.test(fullText)) return clamp(llmHours, 1, 40);
  return undefined;
}

function upsertHabitFromChat(rawTitle: string, cue?: string, target?: string, date = today()): { habit: Habit; isNew: boolean } {
  const s = db();
  const title = cleanHabitTitle(rawTitle);
  const existing = s.habits.find((h) => h.title === title || cleanHabitTitle(h.title) === title);
  if (existing) {
    if (cue) existing.cue = cue.slice(0, 100);
    if (target) existing.target = target.slice(0, 100);
    save();
    return { habit: existing, isNew: false };
  }
  const h: Habit = {
    id: uid('h_'),
    title: title.slice(0, 100),
    cue: (cue || '').slice(0, 100),
    target: (target || '').slice(0, 100),
    createdAt: date,
    logs: [],
    redesigns: [],
  };
  s.habits.push(h);
  save();
  return { habit: h, isNew: true };
}

async function createGoalFromChat(
  rawTitle: string,
  deadline: string,
  opts: { why?: string; deadlineType?: 'fixed' | 'flexible'; weeklyHours?: number },
): Promise<{ goal: Goal; isNew: boolean }> {
  const s = db();
  const title = cleanGoalTitle(rawTitle);
  const existing = s.goals.find((g) => g.status === 'active' && (g.title === title || cleanGoalTitle(g.title) === title));
  if (existing) return { goal: existing, isNew: false };
  const goal = await planGoal(
    {
      title: title.slice(0, 200),
      why: (opts.why || '').slice(0, 500),
      deadline,
      deadlineType: opts.deadlineType || (looksFixed(title) ? 'fixed' : 'flexible'),
      weeklyHours: opts.weeklyHours || s.profile.weeklyHours || 6,
    },
    s.profile,
  );
  s.goals.unshift(goal);
  save();
  return { goal, isNew: true };
}

/** 规则引擎与快速通道：多轮合成习惯或目标名称并判断缺失信息 */
async function ruleHandleCreation(flow: CreationFlow, date: string): Promise<string> {
  if (flow.kind === 'habit') {
    const pieces = flow.userMessages.map(cleanHabitTitle).filter((x) => x && !/^(习惯|新习惯|好习惯)$/.test(x));
    let cand = pieces[pieces.length - 1] || '';
    if (pieces.length >= 2) {
      const first = pieces[0];
      const last = pieces[pieces.length - 1];
      if (/早起|起床/.test(first) && !/起/.test(last)) cand = `${last}起床`;
      else if (/早睡|睡觉|入睡/.test(first) && !/睡/.test(last)) cand = `${last}睡觉`;
      else if (!last.includes(first) && first.length <= 6) cand = `${last}${first}`;
    }
    if (cand && !/^每天|每晚|每周|早|晚|睡前|午|通勤|饭后/.test(cand)) cand = `每天${cand}`;
    const vague = isVagueHabit(cand, flow.text);
    if (vague === 'empty') return '好呀！你想养成什么具体的习惯呢？比如“每天吃早饭”“睡前看书 15 分钟”或“每天早上 8:00 起床”。';
    if (vague === 'need_time') return '好呀！你打算把时间定在每天几点呢（比如“早上 8:00 起床”或“23:30 前睡觉”）？';
    if (vague === 'need_detail') return '好呀！关于这个习惯，你打算每天在什么时候做、每次坚持多久或多少量呢（比如“睡前看书 15 分钟”或“下班后慢跑 20 分钟”）？';
    const { habit, isNew } = upsertHabitFromChat(cand, undefined, undefined, date);
    if (!isNew) return `习惯「${habit.title}」已经在你的清单里啦，可以直接在上方今日清单里打卡，或者跟我说说今天做到了没～`;
    return `已经帮你建好习惯「${habit.title}」，并加到上方的今日清单里啦！`;
  }

  // 目标创建：按分句提取目标主题，过滤掉纯时间/每周小时数补充句
  const PURE_TIME_CLAUSE = /^(?:计划|打算|准备|大概|大约|在|用)?\s*(?:(?:\d+(?:\.\d+)?|[一二两三四五六七八九十半]+)\s*个?\s*(?:周|星期|礼拜|月|天|年)|半年|一年|年底|今年底|月底|下个月|明年\d*月|\d{4}[-年/.]\d{1,2}[-月/.]\d{1,2}|\d{1,2}月\d{1,2}[日号]?|\d{1,2}月(?:底|末|前))\s*(?:内|后|前|左右|之内)?\s*(?:完成|达成|考|考完|结束|搞定|吧|呢|呀|啦)*$/;
  const clauses: string[] = [];
  for (const msg of flow.userMessages) {
    for (const raw of cleanGoalTitle(msg).split(/[，,；;。！!\n]+/)) {
      const c = raw
        .replace(/(?:每周|每天)(?:投入|抽出|花|学|练|大概|约)*\s*(?:\d+(?:\.\d+)?|[一二两三四五六七八九十半]+)\s*个?\s*小时/g, '')
        .trim();
      if (!c || /^(目标|新目标|计划|flag)$/i.test(c)) continue;
      if (PURE_TIME_CLAUSE.test(c)) continue;
      clauses.push(c);
    }
  }
  const cand = clauses.join('，') || cleanGoalTitle(flow.userMessages[0] || '');
  const deadline = parseDeadline(flow.text, date);
  const vagueTitle = isVagueGoal(cand, flow.text);
  if (vagueTitle && !deadline) return '好呀！你想达成什么具体目标（比如考过什么证书、读完几本书、减重多少斤），计划在什么时候前完成？';
  if (vagueTitle) return '好呀！时间周期我记下了，那你具体想达成什么目标或成果呢（比如考到多少分、完成什么作品）？';
  if (!deadline) return `没问题！关于「${cand}」，你计划在什么时候前完成（比如 8 周、3 个月、或者年底前）？每周大概能抽出几个小时？`;
  const weeklyHours = parseWeeklyHours(flow.text) || db().profile.weeklyHours || 6;
  const { goal, isNew } = await createGoalFromChat(cand, deadline, { weeklyHours });
  if (!isNew) return `目标「${goal.title}」已经在你的成长计划里啦，可以在“成长”页查看详情。`;
  return `已经帮你创建好目标「${goal.title}」（截止 ${goal.deadline}，每周投入 ${goal.weeklyHours} 小时），并拆解了 ${goal.milestones.length} 个阶段、${goal.tasks.length} 项任务，可以在“成长”页查看完整计划啦！`;
}

interface LLMCompanionTurn {
  intent: 'chat' | 'ask_info' | 'create_habit' | 'update_habit' | 'create_goal' | 'update_goal' | 'log' | 'replan';
  reply: string;
  /** 改计划：挪日期、整体顺延、移出、简化、拆分 */
  planOps?: PlanOp[];
  /** 为什么要改（用户的原话概括），记进航线修正记录 */
  planWhy?: string;
  planReason?: BlockReason;
  /** 用户在这句话里明确说了做到/没做到的今日习惯和任务（用清单里的 id） */
  habitLogs?: { id: string; done: boolean; value?: string }[];
  taskLogs?: { id: string; done: boolean; reason?: BlockReason }[];
  habit?: { title?: string; cue?: string; target?: string };
  goal?: { id?: string; title?: string; why?: string; deadline?: string; weeks?: number; deadlineType?: 'fixed' | 'flexible'; weeklyHours?: number };
}

/** 聊天中直接打卡：习惯记为 journal 来源（手动打过的不覆盖），任务直接标记。返回实际改动的条目 */
function applyChatLogs(
  date: string,
  habitLogs: { id: string; done: boolean; value?: string }[] = [],
  taskLogs: { id: string; done: boolean; reason?: BlockReason }[] = [],
): string[] {
  const s = db();
  const changed: string[] = [];
  for (const u of habitLogs) {
    const h = s.habits.find((x) => x.id === u.id);
    if (!h || typeof u.done !== 'boolean') continue;
    const cur = h.logs.find((l) => l.date === date);
    if (cur && cur.source !== 'journal' && cur.done === u.done) continue;
    h.logs = h.logs.filter((l) => l.date !== date);
    h.logs.push({ date, done: u.done, value: cleanValue(u.value), source: 'journal' });
    h.logs.sort((a, b) => a.date.localeCompare(b.date));
    changed.push(`「${h.title}」${u.done ? '做到了' : '没做到'}`);
  }
  for (const u of taskLogs) {
    for (const g of s.goals) {
      const t = g.tasks.find((x) => x.id === u.id);
      if (!t || t.rescheduled) continue;
      if (u.done && t.status !== 'done') {
        t.status = 'done';
        t.doneAt = date;
        t.reason = undefined;
        t.reasonNote = undefined;
        changed.push(`「${t.title}」完成`);
      } else if (!u.done && t.status === 'todo') {
        t.reason = REASONS.includes(u.reason as BlockReason) ? u.reason : 'other';
        changed.push(`「${t.title}」没做`);
      }
    }
  }
  if (changed.length) save();
  return changed;
}

const LOG_ALL = /(?:都|全部|全都|两个都|几个都|所有)(?:做到|完成|打卡|搞定|做了)|(?:打卡|记上|勾上|标记)(?:一下)?(?:今天的?)?(?:所有|全部|两个|几个|这些)?(?:习惯|任务)/;
const LOG_DONE = /(做到|完成|做完|做了|搞定|打卡|记上|勾上|起了|起来了|吃了|跑了|看了|读了|背了|练了|听了|写了)/;
const LOG_MISS = /(没(有)?(做|起|吃|跑|看|读|背|练|听|写|完成|做到)|忘了|起不来|睡过头|又没|没能)/;
/** 习惯标题里能代表这件事的词：去掉时间、频率这类修饰 */
function habitKeys(title: string): string[] {
  const core = title.replace(/每天|每晚|每周|早上|晚上|中午|睡前|通勤路上|\d+[:：]\d+|\d+\s*(?:分钟|小时|点半?)|[一二两三四五六七八九十]+点半?|前|之前/g, ' ');
  const keys = new Set<string>();
  for (const m of core.matchAll(/[一-龥]{2,}/g)) for (let i = 0; i + 2 <= m[0].length; i++) keys.add(m[0].slice(i, i + 2));
  // 起床类：用户常说“起了”“几点起”
  if (/起床|早起/.test(title)) keys.add('起');
  if (/睡/.test(title)) keys.add('睡');
  return [...keys];
}
function clockValue(text: string): string | undefined {
  const m = text.match(/(\d{1,2})\s*[:：点]\s*(\d{2}|半)?/);
  return m ? `${m[1].padStart(2, '0')}:${m[2] === '半' ? '30' : m[2] || '00'}` : undefined;
}

/** 规则兜底：从最后一句话里找今天清单上被提到的习惯和任务 */
function ruleChatLogs(text: string, o: ReviewOpening) {
  const habitLogs: { id: string; done: boolean; value?: string }[] = [];
  const taskLogs: { id: string; done: boolean }[] = [];
  if (CREATE_INTENT.test(text) && !LOG_ALL.test(text)) return { habitLogs, taskLogs };
  // “明天几点起床”这类是计划，不是今天的打卡
  const parts = text.split(/[，,。！？!?\n；;]/).map((x) => x.trim()).filter((x) => x && !/明天|明早|今晚|待会|等会|打算|准备|计划/.test(x));
  const all = LOG_ALL.test(text) && !LOG_MISS.test(text);
  for (const h of o.habits) {
    if (all && !/任务/.test(text)) { habitLogs.push({ id: h.id, done: true }); continue; }
    const keys = habitKeys(h.title);
    const sent = parts.find((x) => keys.some((k) => x.includes(k)) && (LOG_DONE.test(x) || LOG_MISS.test(x)));
    if (!sent) continue;
    habitLogs.push({ id: h.id, done: !LOG_MISS.test(sent), value: /起|睡/.test(h.title) ? clockValue(sent) : undefined });
  }
  for (const t of o.tasks.filter((x) => x.status === 'todo')) {
    if (all && /任务|都|全部|所有/.test(text) && !/习惯/.test(text)) { taskLogs.push({ id: t.id, done: true }); continue; }
    const need = Math.max(2, Math.ceil((t.title.length - 1) * 0.3));
    const sent = parts.find((x) => overlap(x, t.title) >= need && (LOG_DONE.test(x) || LOG_MISS.test(x)));
    if (!sent) continue;
    taskLogs.push({ id: t.id, done: !LOG_MISS.test(sent) });
  }
  return { habitLogs, taskLogs };
}

const UNDO_TIP = '不合适的话，说一句“撤销”就能改回去。';

function planReply(changes: string[], lead = '好，已经帮你调整了：'): string {
  return `${lead}\n${changes.map((c) => `· ${c}`).join('\n')}\n${UNDO_TIP}`;
}

type ReviewAction = Exclude<LLMCompanionTurn['intent'], 'chat' | 'ask_info'> | 'undo';
const UNSUPPORTED_ACTION_REPLY = /(?:已|我帮你|我给你|我为你|我把).{0,12}(?:打卡|勾上|标记|记上|记下|创建|建好|修改|调整|删除|撤销|更新)|哪个(?:习惯|任务)|哪一项.{0,5}打卡/;

// 默认只读。动作必须来自用户的祈使句，不能由历史话题、模型输出或清单相似度授权。
function requestedAction(raw: string): ReviewAction | undefined {
  const text = raw.trim().replace(/[。！？!?，,\s]+$/, '');
  if (/不用|不要|不需要|不想|别帮|别给|先别|暂不|不打卡|只想|只是|帮我分析|帮我解释|帮我看看|帮我想想|假如|如果|比如|假设|怎么|如何|为什么|是否|能否撤销|要不要|该不该|可不可以不|[“「"‘].*(打卡|创建|撤销|修改|删除)/.test(text)) return;
  if (/^(打卡|建(?:立)?|创建|调整|修改|提前|撤销|取消).{0,40}(?:很难|真难|困难|有什么|的好处|的方法|的意义|的原因|了|过|真好|很开心|太难|真累|失败|完成任务)/.test(text)) return;
  const request = text.match(/^(?:可以|能不能|能|可不可以)?(?:请|麻烦)?(?:你)?(?:帮我|给我|替我|帮忙)/);
  if (!request && /[?？]|吗[啊呀呢]?$|行不行|好不好|怎么样/.test(raw)) return;
  const command = text.slice(request?.[0].length ?? 0).replace(/^(?:请你|麻烦你|请)/, '');
  if (/^(?:撤销|撤回|还原|改回去|改回来|恢复原来)(?:一下|刚才的?调整|上一步|上次操作|刚才的?操作|吧)?$/.test(command)) return 'undo';
  if (/^(?:打卡|勾上|标记为完成|标为完成|标成完成)(?!了|过|的|是|很|有|真|后|时|前|失败|成功|记录|功能|提醒)/.test(command)
      || /^(?:帮我|替我|给我|请|麻烦你|把|给).{0,42}(?:打个?卡|勾上|标记?为完成|标成完成)(?:一下|吧|吗)?$/.test(text)
      || /[，,。]\s*(?:帮我|请)?(?:打卡|勾上)(?:一下|吧)?$/.test(text)) return 'log';
  if (/^(?:新建|创建|新增|添加|设定|制定|设立|建立|(?:再)?[建加定设立](?=个|一个|一项|目标|习惯|计划|flag))(?!了|过).{0,40}(?:目标|习惯|计划|flag)/i.test(command)
      || (request && /^(?:养成|培养|建立|建|定|设|加|立).{0,40}(?:习惯|目标|计划)/.test(command))) {
    return command.includes('习惯') ? 'create_habit' : 'create_goal';
  }
  if (/^(?:把|将|修改|更新|调整|更改|重命名|改一下|改成|改为)/.test(command) && /改|更新|调整|重命名/.test(command)) {
    if (/习惯|触发场景/.test(command)) return 'update_habit';
    if (/目标|截止日|每周投入/.test(command) && !/任务/.test(command)) return 'update_goal';
  }
  if ((request || /任务|计划|安排|清单/.test(command) || /^(?:把|将).{1,30}(?:挪到|移到|改到|换到|调到)/.test(command))
      && /^(?:把|将|调整|修改|重排|重新安排|挪|推迟|顺延|简化|拆分|删除|删掉|移出|取消|添加|新增|加个|加一个|提前)/.test(command)
      && /挪到|移到|改到|换到|调到|往后推|推迟|顺延|提前|简化|拆分|移出|删掉|删除|取消|调整计划|重排|重新安排|(?:新增|添加|加个|加一个).{0,16}任务/.test(command)) return 'replan';
}

function reflectionFallback(text: string): string {
  if (/书|读了|阅读/.test(text)) {
    if (/你(?:知道|听说|了解|看过|读过)/.test(text)) return '我不太确定自己了解这本书。你读到哪一段时最有感触？';
    return '今天读的内容里，有没有哪一点让你特别想记下来？';
  }
  return '今天这段经历里，什么让你印象最深？';
}

/** 产品身份与运行配置由服务端直接回答，不交给模型猜测，也不触发清单操作。 */
function assistantInfo(text: string): string | undefined {
  const q = text.replace(/[\s，。？！,.?!]/g, '');
  if (q.length <= 40 && /(?:你们?|路书|当前|现在|底层|背后|用的).{0,12}(?:什么|哪个|哪种|啥|哪款).{0,5}模型|(?:你们?|路书|当前|底层).{0,10}模型(?:是|叫|用).{0,4}(?:什么|哪个|啥|哪款)/.test(q)) {
    return canChat() ? `当前用的是 ${llmInfo.model}。`
      : '当前对话使用路书的本地规则，云端模型暂未启用或不可用。';
  }
  if (/^(?:请问)?你(?:到底)?是谁[啊呀呢吗]*$/.test(q)) return '我是路书，可以陪你聊今天的生活，也能帮你整理日记、安排目标。';
  if (/^(?:我让你|请|麻烦)?你?(?:说句|说一句|说个|说点)话[呀啊吧呢呗]*$|^在吗[呀啊]?$/.test(q)) return '我在呢。很高兴见到你！';
  if (/说一?句话.{0,5}记(?:下|了).{0,3}(?:啥|什么)/.test(q)) return '你只是让我说句话，不需要打卡。聊天记录和日记是分开的，保存日记要点“整理成日记”。';
}

export async function companionReply(messages: ChatMessage[], date = today()): Promise<string> {
  const last = messages.at(-1);
  if (last?.role !== 'user') return '我在听。';
  const info = assistantInfo(last.content);
  if (info) return info;
  const lastText = last.content;
  const flow = activeCreationFlow(messages, date);
  const action = flow.kind ? (flow.kind === 'goal' ? 'create_goal' : 'create_habit') : requestedAction(lastText);
  if (action === 'log' && /^(?:请|麻烦)?(?:你)?(?:帮我|给我|替我)?打个?卡(?:一下|吧|吗)?[。？！!?]*$/.test(lastText.trim())) {
    return '你想给哪个习惯或任务打卡？';
  }
  if (action === 'undo') {
    const undone = undoPlan();
    return undone ? `好，已经改回原来的安排了（撤销了：${undone.join('；')}）。` : '最近半小时没有在聊天里改过计划，没有可以撤销的。';
  }
  const transcript = JSON.stringify({ history: messages.slice(0, -1).map(({ role, content }) => ({ role, content })), currentUserMessage: lastText });
  if (!action || ((action === 'create_habit' || action === 'create_goal') && !flow.active)) {
    const context = /我的目标|我的习惯|我的计划|今日清单|今天有.*任务|进度如何/.test(lastText)
      ? `今天是${date}。只读参考：${checklistText(reviewOpening(date))}\n${planText(date)}` : '';
    const legacyModelAnswer = messages.slice(-6, -1).some(m =>
      m.role === 'assistant' && m.content.startsWith('我是路书，当前配置的云端模型是 ') && m.content.endsWith('这条回答由路书直接提供。'));
    const chat = await chatJSON<{ reply: string }>(
      `你是路书。自然回应 currentUserMessage，history 仅作背景。直接回答问题，简单问题用一句话，不附加署名或来源说明。
可以讨论目标和给建议，不主动核对清单、追问期限或作息。本轮仅聊天，不能执行操作，不能声称已记录或修改数据。
不要猜测内部配置或历史回复的动机。不确定就直说。${legacyModelAnswer ? '仅在用户追问来源时说明：旧版模板在模型名称后附了来源说明，这是服务端固定文案，仅用于模型名称问答。' : ''}
只返回 {"reply":"回复内容"}。`,
      context + '\n' + transcript,
    );
    const reply = typeof chat?.reply === 'string' ? chat.reply.trim() : '';
    if (reply && !UNSUPPORTED_ACTION_REPLY.test(reply)) return reply;
    return /这本书|读书|看书|看了.{0,8}书|阅读|复盘|记录一下今天/.test(lastText) ? reflectionFallback(lastText) : fallbackReply(lastText);
  }

  const opening = reviewOpening(date);
  const existingGoals = db().goals.filter((g) => g.status === 'active').map((g) => `[${g.id}]「${g.title}」（截止 ${g.deadline}，每周 ${g.weeklyHours}h）`).join('；') || '无';
  const existingHabits = db().habits.map((h) => `「${h.title}」${h.target ? `（标准：${h.target}）` : ''}`).join('；') || '无';

  const llm = await chatJSON<LLMCompanionTurn>(
    `你是「路书」，帮用户把目标走到终点的 AI 伙伴，正在陪用户做每日复盘。语气温和、真诚，像朋友，不说教，不审问。

【核心规则】
本轮唯一允许的操作是 ${action}，不明确时只澄清，不得执行其他操作。
只回答 currentUserMessage。history 只作背景，不重复执行旧请求。用户换话题时停止上一个流程，禁止把历史对话拼成目标或习惯。
1. 顺着用户的话题聊，绝不硬拽回今日清单：
   - 开场白（第一条 AI 消息）已经问过今日任务和今日习惯了。
   - 如果用户说的是跟今日清单无关的事情（比如聊工作、心情、日常事件，或者让你帮忙建目标/习惯），请完全顺着用户当前说的内容回应，**严禁**在回复里再次追问、提醒或核对今日清单上未提及的任务或习惯（不要说“不过今天清单上还有两件事想跟你对一下”“顺便问下今天那个任务做了吗”这类话）。
   - 只有当用户自己主动提到清单里的某项任务没做、且没说原因时，才温和问一句原因（时间不够、太难、不想做还是有意外）。用户提到进展时给予具体肯定。
2. 仅当用户明确要求建立「习惯」或「目标」，或正在紧接着补充该请求的必要信息时才进入创建流程：
   - 建立习惯（habit）：
     - 关键信息是「具体要养成什么习惯行为」（如“每天吃早饭”“每天早上 8:00 起床”“睡前看书 15 分钟”）。
     - 若缺失关键信息：例如只说“帮我建个习惯”、或只说“早起/早睡”但没说具体几点、或只说“运动/看书/学习”但没说具体做什么或每次多久，将 intent 设为 "ask_info"，在 reply 中温和询问缺失的信息。
     - 若具体习惯行为已经明确（如“帮我建一个每天吃早饭的习惯”，或在追问后用户补充了时间/细节），将 intent 设为 "create_habit"，填好 habit: { title, cue, target }，reply 中确认已建好（不要追问今日清单里的其他事）。
     - 用户明确要求修改习惯的触发时间、场景或标准时，将 intent 设为 "update_habit"，填好 habit: { title, cue, target }。
   - 建立目标（goal）：
     - 关键信息必须同时具备两项：①「具体要达成的目标内容（title）」；②「截止日期或持续周期（deadline 或 weeks，如“12周”“3个月”“年底前”“2027-01-31”）」。
     - 只要缺少其中任何一项（比如用户只说“帮我定个考雅思7分的目标”但没说多久完成/哪天考，或者只说“帮我建个目标”），都属于**缺失关键信息**，必须将 intent 设为 "ask_info"，在 reply 中询问用户缺失的完成期限或具体目标内容（可顺带问每周能投入几小时），此时绝对不要设为 create_goal。
     - 当目标内容和完成期限都已明确（包括多轮对话补充完整后），将 intent 设为 "create_goal"，填好 goal: { title, why, deadline, weeks, deadlineType, weeklyHours }。注意：goal.title 必须是精炼干净的目标名称（例如「年底前完成跳槽」「雅思 7 分」），不要照抄用户整句口语；如果用户只是在聊/追问之前已建目标是怎么建的，属于普通对话（intent 设为 "chat"），不要新建目标。
     - 修改已有目标（update_goal）：当用户要求修改已有目标的名称/标题、动机（why）、截止日期（deadline）或每周投入小时数（weeklyHours）时，必须将 intent 设为 "update_goal"，在 goal 里填好 id（下方“已有目标”方括号里的 id）及要修改的字段（如 title）。严禁在 intent 不是 "update_goal" 时假装回复“已经帮你改好了”。
3. 支持在聊天中直接打卡今日清单里的习惯和任务（严格区分“打卡”和“聊今天的生活”）：
   - 只有当用户明确要求打卡并能确定对应的清单条目时，才将 intent 设为 "log"，并在 habitLogs / taskLogs 里填上对应条目方括号里的 id 和 done（true 做到 / false 没做到）；起床、睡觉类习惯如果说了具体时间，填到 value（如 "09:20"）。任务没做时可填 reason（no_time / too_hard / unwilling / unexpected / other）。
   - 如果用户只是分享今天做了什么、看了什么书、去了哪儿、发生了什么事、心情如何，而这件事**不在「今日清单」里**，这属于日常复盘聊天，**必须将 intent 设为 "chat"**（不要设为 "log"），顺着话题真诚回应。
   - 清单已完成的事项，用户只是在补充细节、分享感受或提问时，按 chat 回应，不重复打卡。一般活动不代表特定习惯（如看书不等于使用微信读书）。
   - 只填用户这句话里明确说到的条目；用户说“都/全部/两个都”时才填清单里全部对应条目。不确定是哪一项时不要填，改用 "chat" 回应。
   - reply 里简短确认记下了哪些（会真实写入，不要说“已打卡”却不填 habitLogs/taskLogs），可以顺着聊一句。
   - 同一句话里如果还说了别的事，也可以一起回应；只汇报完成情况不代表要求打卡。chat 和 ask_info 不要附带任何写入操作。
4. 支持在聊天中直接改计划（下方“当前计划”里方括号是 id）：
   - 用户想挪日期、整体往后推、把某项移出计划、把太难的任务简化或拆小、加一项任务时，将 intent 设为 "replan"，在 planOps 里给出具体操作：
     - {"op":"move","taskId":"","due":"YYYY-MM-DD"}：把一项任务挪到某天
     - {"op":"shift","goalId":"可选","from":"YYYY-MM-DD","to":"可选","days":2}：把某段时间里的未完成任务整体往后推 days 天（负数为提前）。比如“这周出差，往后推两天”→ from 填今天
     - {"op":"drop","taskId":""}：移出计划（以后都不做了）。用户说某项“不做了/不要了/删掉/去掉/移出”这类以后都不打算做的话，用 drop；只是说“今天没做”时才算打卡（log）
     - {"op":"edit","taskId":"","title":"新的更小的任务","estimateHours":0.5}：简化任务
     - {"op":"add","goalId":"","title":"","due":"YYYY-MM-DD","estimateHours":1}：新增任务。拆分 = 把原任务 edit 成第一小步（日期不变）+ add 后续几步，后续几步排在原任务日期之后的一两天里，不要都堆在今天
   - planWhy 用一句话概括用户为什么要改（如“这周出差”），planReason 填 no_time / too_hard / unwilling / unexpected / other。
   - 截止日不能改的目标（考试等），不要把任务排到截止日之后；时间不够时优先建议 drop 或 edit 减量，而不是往后推。
   - 用户只说“这周好忙”“有点跟不上”但没说要怎么改时，不要擅自改，用 "chat" 问一句想怎么调（比如往后推几天，还是减掉一部分），可以给一个具体建议。
   - 用户说清楚了要怎么改，就直接改，不要再反问确认（改完可以撤销）。reply 里简短说明改了什么。
5. 普通日常对话将 intent 设为 "chat"，每次回复 1-3 句话：先回应用户说的事或感受，再顺着当前话题自然交流。当用户把今天的情况聊得差不多时，可以温和提醒点下方的“整理成日记”。不要编造用户没说过的事。

输出 JSON 格式：
{"intent":"chat"|"ask_info"|"create_habit"|"update_habit"|"create_goal"|"update_goal"|"log"|"replan","reply":"给用户的回复","planOps":[],"planWhy":"","planReason":"","habitLogs":[{"id":"","done":true,"value":""}],"taskLogs":[{"id":"","done":true,"reason":""}],"habit":{"title":"","cue":"","target":""},"goal":{"id":"","title":"","why":"","deadline":"YYYY-MM-DD","weeks":12,"deadlineType":"fixed"|"flexible","weeklyHours":6}}`,
    `今天日期：${date}\n${db().profile.permissions.useJournal ? userContext() : ''}\n已有目标：${existingGoals}\n已有习惯：${existingHabits}\n今日清单（方括号里是 id；仅在用户主动提到对应事项时参考，严禁主动追问未提及的事项）：\n${checklistText(opening)}\n当前计划（改计划时用，方括号里是 id）：\n${planText(date)}\n\n对话记录：\n${transcript}`,
  );

  if (llm && typeof llm.reply === 'string') {
    // 普通问答与澄清不执行模型夹带的写操作。
    if (llm.intent === 'chat' || llm.intent === 'ask_info') {
      if (!flow.active && ASK_FOLLOWUP.test(llm.reply) && !/睡|起床|目标|习惯|计划/.test(lastText)) return fallbackReply(lastText);
      if (!llm.reply.trim() || /(?:已|帮你|给你).{0,6}(?:打卡|勾上|记上|记下)/.test(llm.reply)) return fallbackReply(lastText);
      return llm.reply.replace(/已经帮你|已为你/g, '我可以帮你');
    }
    if (llm.intent !== action) return '我没能确认这次操作，没有改动。请再说一下要改哪一项。';
    if (llm.intent === 'replan') {
      const ops = Array.isArray(llm.planOps) ? llm.planOps : [];
      let changes = applyPlanOps(ops, date, String(llm.planWhy || lastText).slice(0, 120), llm.planReason);
      if (!changes.length) changes = applyPlanOps(rulePlanOps(lastText, date), date, lastText.slice(0, 120));
      if (changes.length) return planReply(changes);
      return llm.reply && !/已(经)?(帮你)?(调整|挪|推|改|移出|删)/.test(llm.reply) ? llm.reply : '想帮你调整，不过没确定是哪几项、要挪到哪天。可以说得具体一点吗？比如“把周三的听力挪到周六”或“这周的任务都往后推两天”。';
    }
    if (llm.intent === 'log') {
      const logged = applyChatLogs(date, Array.isArray(llm.habitLogs) ? llm.habitLogs : [], Array.isArray(llm.taskLogs) ? llm.taskLogs : []);
      if (logged.length) {
        const ok = llm.reply && !/没(能|法|办法)(帮你)?(打卡|记)/.test(llm.reply);
        // 确认一定要说清楚记了什么；模型的回复里没提到“记/打卡”时，补一句
        if (ok && /记上|记下|打卡|勾上|标记/.test(llm.reply)) return llm.reply;
        return `已帮你记上：${logged.join('、')}。${ok ? llm.reply : ''}`;
      }
      // 模型说要打卡但没给出有效条目：用规则再找一次
      const r = ruleChatLogs(lastText, opening);
      const again = applyChatLogs(date, r.habitLogs, r.taskLogs);
      if (again.length) return `好，已经记上：${again.join('、')}。`;
      return '你想给哪个习惯或任务打卡？也可以直接点上方清单里的圆圈。';
    }
    if (llm.intent === 'create_habit') {
      const rawTitle = llm.habit?.title || flow.text;
      const vague = isVagueHabit(rawTitle, flow.text);
      if (vague === 'empty') return '好呀！你想养成什么具体的习惯呢？比如“每天吃早饭”“睡前看书 15 分钟”或“每天早上 8:00 起床”。';
      if (vague === 'need_time') return '好呀！你打算把时间定在每天几点呢（比如“早上 8:00 起床”或“23:30 前睡觉”）？';
      if (vague === 'need_detail') return '好呀！关于这个习惯，你打算每天在什么时候做、每次坚持多久或多少量呢（比如“睡前看书 15 分钟”或“下班后慢跑 20 分钟”）？';
      const { habit, isNew } = upsertHabitFromChat(rawTitle, llm.habit?.cue, llm.habit?.target, date);
      if (!isNew) return `习惯「${habit.title}」已经在你的清单里啦，可以直接在上方今日清单里打卡，或者跟我说说今天做到了没～`;
      return llm.reply && /已经帮你|已为你/.test(llm.reply)
        ? llm.reply
        : `已经帮你建好习惯「${habit.title}」，并加到上方的今日清单里啦！`;
    }
    if (llm.intent === 'update_habit') {
      const s = db();
      const targetTitle = cleanHabitTitle(llm.habit?.title || '');
      const h = s.habits.find((x) => x.title === targetTitle || cleanHabitTitle(x.title) === targetTitle) || (s.habits.length === 1 ? s.habits[0] : undefined);
      if (!h) return '你想修改哪个习惯？';
      if (targetTitle && targetTitle.length >= 2) h.title = targetTitle.slice(0, 100);
      if (llm.habit?.cue) h.cue = String(llm.habit.cue).slice(0, 100);
      if (llm.habit?.target) h.target = String(llm.habit.target).slice(0, 100);
      save();
      return llm.reply || `已经帮你更新好习惯「${h.title}」的设置啦！`;
    }
    if (llm.intent === 'create_goal') {
      const rawTitle = llm.goal?.title || flow.text;
      const title = cleanGoalTitle(rawTitle);
      const deadline = parseDeadline(flow.text, date, llm.goal?.deadline, llm.goal?.weeks);
      const vagueTitle = isVagueGoal(title, flow.text);
      if (vagueTitle && !deadline) return '好呀！你想达成什么具体目标（比如考过什么证书、读完几本书、减重多少斤），计划在什么时候前完成？';
      if (vagueTitle) return '好呀！时间周期我记下了，那你具体想达成什么目标或成果呢（比如考到多少分、完成什么作品）？';
      if (!deadline) return `没问题！关于「${title}」，你计划在什么时候前完成（比如 8 周、3 个月、或者年底前）？每周大概能抽出几个小时？`;
      const weeklyHours = parseWeeklyHours(flow.text, llm.goal?.weeklyHours) || db().profile.weeklyHours || 6;
      const deadlineType = llm.goal?.deadlineType === 'fixed' || llm.goal?.deadlineType === 'flexible' ? llm.goal.deadlineType : undefined;
      const { goal, isNew } = await createGoalFromChat(title, deadline, { why: llm.goal?.why, deadlineType, weeklyHours });
      if (!isNew) return `目标「${goal.title}」已经在你的成长计划里啦，可以在“成长”页查看详情。`;
      return `已经帮你创建好目标「${goal.title}」（截止 ${goal.deadline}，每周投入 ${goal.weeklyHours} 小时），并拆解了 ${goal.milestones.length} 个阶段、${goal.tasks.length} 项任务，可以在“成长”页查看完整计划啦！`;
    }
    if (llm.intent === 'update_goal') {
      const s = db();
      const active = s.goals.filter((g) => g.status === 'active');
      const target = llm.goal?.id ? active.find((g) => g.id === llm.goal?.id) : active.length === 1 ? active[0] : undefined;
      if (!target) return '你想修改哪个目标？';
      const changes: string[] = [];
      const nextTitle = cleanGoalTitle(llm.goal?.title || '');
      if (nextTitle && nextTitle.length >= 2 && nextTitle !== target.title) {
        target.title = nextTitle.slice(0, 100);
        changes.push(`名称改为「${target.title}」`);
      }
      if (llm.goal?.why && llm.goal.why.trim() && llm.goal.why.trim() !== target.why) {
        target.why = llm.goal.why.trim().slice(0, 300);
        changes.push('更新了目标动机');
      }
      if (llm.goal?.deadline && /^\d{4}-\d{2}-\d{2}$/.test(llm.goal.deadline) && llm.goal.deadline !== target.deadline) {
        target.deadline = llm.goal.deadline;
        changes.push(`截止日改为 ${target.deadline}`);
      }
      if (typeof llm.goal?.weeklyHours === 'number' && llm.goal.weeklyHours >= 1 && llm.goal.weeklyHours <= 40 && llm.goal.weeklyHours !== target.weeklyHours) {
        target.weeklyHours = llm.goal.weeklyHours;
        changes.push(`每周投入改为 ${target.weeklyHours} 小时`);
      }
      if (changes.length) {
        save();
        return llm.reply || `已经帮你更新目标：${changes.join('，')}。`;
      }
    }
    return '没有找到需要修改的内容，数据没有变动。';
  }

  // 离线兜底也只能执行当前请求对应的操作。
  if (action === 'create_goal' || action === 'create_habit') {
    return ruleHandleCreation(flow, date);
  }
  if (action === 'replan') {
    const planned = applyPlanOps(rulePlanOps(lastText, date), date, lastText.slice(0, 120));
    return planned.length ? planReply(planned) : '你想调整哪项任务，怎么调整？';
  }
  if (action === 'log') {
    const r = ruleChatLogs(lastText, opening);
    const logged = applyChatLogs(date, r.habitLogs, r.taskLogs);
    return logged.length ? `好，已经记上：${logged.join('、')}。` : '你想给哪个习惯或任务打卡？';
  }
  return '暂时没能处理这次修改，数据没有变动。';
}

// 模型无有效结果时，不按轮数切换话题，也不声称已写入。
function fallbackReply(text: string): string {
  if (/[?？]|怎么|什么|为什么|吗$/.test(text)) return '我暂时没法回答这个问题。你可以稍后再问一次。';
  if (/这本书|读书|看书|阅读/.test(text)) return reflectionFallback(text);
  const neg = countHits(text, NEGATIVE) + countHits(text, STRESS);
  if (neg > countHits(text, POSITIVE)) return '听起来挺不容易的。你愿意的话，可以接着说。';
  return '我在听，你可以接着说。';
}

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

export async function extractJournal(messages: ChatMessage[], date = today()): Promise<Omit<JournalEntry, 'id'>> {
  const tasks = relevantTasks(date);
  const userText = messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
  const fallback = ruleExtract(messages, userText, date, tasks);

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
    `日期：${date}\n候选任务：\n${tasks.map((t) => `${t.id} | ${t.title} | 目标：${t.goalTitle} | 截止 ${t.due}`).join('\n') || '无'}\n候选习惯：\n${db().habits.map((h) => `${h.id} | ${h.title} | 标准：${h.target || '完成即可'}`).join('\n') || '无'}\n\n对话：\n${messages.map((m) => `${m.role === 'user' ? '用户' : 'AI'}：${m.content}`).join('\n')}`,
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
    habitUpdates: habitUpdates.length ? habitUpdates : fallback.habitUpdates,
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

/** 没有大模型时，用习惯名里的关键词粗略识别习惯打卡 */
function ruleHabits(userText: string): HabitUpdate[] {
  const out: HabitUpdate[] = [];
  for (const h of db().habits) {
    const words = [...h.title.matchAll(/[一-龥]{2}/g)].map((m) => m[0]).filter((w) => !/每天|早上|晚上|分钟|小时|睡前/.test(w));
    for (const sent of sentences(userText)) {
      if (CREATE_INTENT.test(sent)) continue;
      if (!words.some((w) => sent.includes(w))) continue;
      const wake = /起/.test(h.title) ? sent.match(/(\d{1,2})[:：点](\d{2}|半)?/) : null;
      const value = wake ? `${wake[1].padStart(2, '0')}:${wake[2] === '半' ? '30' : wake[2] || '00'}` : undefined;
      const missed = /没(有)?|又|晚了|起不来|睡过头|忘了/.test(sent);
      out.push({ habitId: h.id, done: !missed, value, note: sent });
      break;
    }
  }
  return out;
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
    habitUpdates: ruleHabits(userText),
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
