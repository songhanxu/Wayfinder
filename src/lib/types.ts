// 前后端共享的数据模型。server 通过 `import type` 引用，运行时会被擦除。

export type ID = string;

export interface Permissions {
  /** 允许 AI 读取生活记录（日记）来做分析 */
  useJournal: boolean;
  /** 允许 AI 在决策模拟中使用收入、资产等财务数据 */
  useFinance: boolean;
  /** 允许 AI 主动发现问题并推送提醒 */
  proactive: boolean;
}

export interface Profile {
  availableDays?: number[];
  timeWindow?: string;
  awayUntil?: string;
  name: string;
  age: number;
  occupation: string;
  education: string;
  yearsExp: number;
  skills: string[];
  /** 每周可投入成长的小时数 */
  weeklyHours: number;
  /** 财务信息由用户自愿填写，未填写为 null，不会传给大模型 */
  annualIncome: number | null;
  assets: number | null;
  monthlyExpense: number | null;
  riskPreference: 'low' | 'medium' | 'high';
  priorities: string[];
  permissions: Permissions;
}

export type MemoryCategory = 'fact' | 'preference' | 'pattern' | 'concern';

export interface MemoryItem {
  id: ID;
  category: MemoryCategory;
  content: string;
  source: 'user' | 'journal' | 'agent';
  sourceId?: ID;
  createdAt: string;
  /** 用户可以决定哪些记忆允许 AI 使用 */
  aiUsable: boolean;
}

export type TaskStatus = 'todo' | 'done' | 'skipped';

export interface Task {
  manual?: boolean;
  id: ID;
  goalId: ID;
  milestoneId: ID;
  title: string;
  /** YYYY-MM-DD */
  due: string;
  estimateHours: number;
  status: TaskStatus;
  doneAt?: string;
  /** 由哪条复盘自动识别完成或没做 */
  evidence?: ID;
  /** 最近一次没做的原因（由 AI 从复盘里判断，用户可修改） */
  reason?: BlockReason;
  reasonNote?: string;
  /** 计划调整时被移出当前计划（重新安排或删减）：保留为历史记录，不再计入进度 */
  rescheduled?: boolean;
  /** 截止日固定时，为了缩小范围被删减（不再补做） */
  dropped?: boolean;
}

export interface Milestone {
  weekly?: { title: string; weekday: number; estimateHours: number }[];
  oneOff?: { title: string; due: string; estimateHours: number }[];
  id: ID;
  title: string;
  level: 'year' | 'quarter' | 'month' | 'phase';
  start: string;
  end: string;
}

export interface Feasibility {
  score: number;
  verdict: string;
  strengths: string[];
  gaps: string[];
  risks: string[];
}

export type DiagnosisCause = 'too_hard' | 'no_time' | 'goal_changed' | 'other';

export interface Adjustment {
  baseline?: {start:string; endExclusive:string; due:number; done:number; hours:number; rate:number|null};
  baseRevision?: string;
  id: ID;
  createdAt: string;
  trigger: string;
  diagnosis: {
    cause: DiagnosisCause;
    explanation: string;
    evidence: string[];
  };
  proposal: {
    summary: string;
    changes: string[];
    weeklyHours?: number;
    deadline?: string;
    /** 拆分或删除的任务 */
    removeTaskIds: ID[];
    addTasks: Omit<Task, 'id' | 'goalId' | 'status'>[];
    /** 顺延的天数，作用于所有未完成任务 */
    shiftDays?: number;
    /** 截止日固定时删减的任务（不再补做） */
    dropTaskIds?: ID[];
  };
  status: 'pending' | 'accepted' | 'rejected';
}

export interface Goal {
  baseline?: string;
  targetResult?: string;
  results?: {date: string; value: string}[];
  previewId?: string;
  generationSource?: 'ai' | 'rules';
  plannedThrough?: string;
  id: ID;
  title: string;
  why: string;
  horizon: 'short' | 'mid' | 'long';
  deadline: string;
  /** fixed：考试、比赛等不能改的日子，落后时缩小范围；flexible：自己定的，可以顺延 */
  deadlineType?: 'fixed' | 'flexible';
  createdAt: string;
  status: 'active' | 'done' | 'paused';
  weeklyHours: number;
  feasibility: Feasibility;
  milestones: Milestone[];
  tasks: Task[];
  adjustments: Adjustment[];
  keywords: string[];
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  at?: string;
}

/** 没做的原因：时间不够 / 太难 / 不想做 / 意外情况 / 其他 */
export type BlockReason = 'no_time' | 'too_hard' | 'unwilling' | 'unexpected' | 'other';

export interface TaskUpdate {
  taskId: ID;
  goalId: ID;
  status: TaskStatus;
  note: string;
  /** 没做时，AI 判断的原因 */
  reason?: BlockReason;
}

export interface HabitUpdate {
  habitId: ID;
  done: boolean;
  /** 实际情况，例如起床时间 07:40 */
  value?: string;
  note: string;
}

export interface JournalEntry {
  id: ID;
  date: string;
  messages: ChatMessage[];
  summary: string;
  events: string[];
  /** 1-5 */
  mood: number;
  moodLabel: string;
  /** 1-5 */
  stress: number;
  stressSources: string[];
  sleep?: { bedtime?: string; wake?: string; late: boolean };
  taskUpdates: TaskUpdate[];
  /** 复盘里识别到的习惯打卡 */
  habitUpdates?: HabitUpdate[];
  memoryCandidates: string[];
  tags: string[];
}

export interface HabitLog {
  date: string;
  done: boolean;
  value?: string;
  note?: string;
  /** manual：手动打卡；journal：从复盘里识别 */
  source?: 'manual' | 'journal';
  journalId?: ID;
}

export interface Habit {
  weekdays?: number[];
  id: ID;
  title: string;
  /** 触发场景，例如“刷牙之后” */
  cue: string;
  target: string;
  goalId?: ID;
  createdAt: string;
  logs: HabitLog[];
  redesigns: HabitRedesign[];
}

export interface HabitRedesign {
  at: string;
  analysis: string[];
  plan: string[];
  /** 采用后写回习惯的新标准与触发场景 */
  newTitle?: string;
  newTarget?: string;
  newCue?: string;
  appliedAt?: string;
}

export type InsightKind = 'goal_risk' | 'pattern' | 'habit' | 'milestone' | 'nudge';

export interface Insight {
  id: ID;
  /** 去重键，同一问题不会重复推送 */
  key: string;
  kind: InsightKind;
  severity: 'info' | 'warn' | 'alert';
  title: string;
  body: string;
  evidence: string[];
  action?: { type: 'replan' | 'habit_redesign' | 'journal' | 'report' | 'pattern_adjust'; targetId?: ID; label: string };
  createdAt: string;
  /** 最近一次内容更新或状态变化的时间 */
  updatedAt?: string;
  /** expired：条件已不成立，自动收起 */
  status: 'new' | 'dismissed' | 'done' | 'expired';
}

/** 记录里发现的“生活因素 × 目标进展”规律 */
export interface Pattern {
  id: string;
  title: string;
  body: string;
  evidence: string[];
  /** 规律回流到成长的建议动作，确认后才生效 */
  suggestion?: {
    label: string;
    detail: string;
    kind: 'habit_relax' | 'move_weekday' | 'lighten_stress_days' | 'review_goal' | 'new_habit';
    goalId?: ID;
    habitId?: ID;
    /** move_weekday：避开的星期（0=周日） */
    weekdays?: number[];
    value?: string;
  };
}

/** 复盘开场：AI 根据成长里的数据决定先聊什么 */
export interface ReviewOpening {
  greeting: string;
  tasks: (Task & { goalTitle: string })[];
  habits: { id: ID; title: string; target: string; done: boolean | null }[];
  behind?: { goalId: ID; title: string; done: number; total: number };
}

/** 个性化目标推荐 */
export interface GoalSuggestion {
  title: string;
  reason: string;
  weeks: number;
  deadlineType: 'fixed' | 'flexible';
}

/** 复盘结束后的一句小结 */
export interface ReviewWrapUp {
  text: string;
  weekDone: number;
  weekTotal: number;
  /** 明天通常很忙时，建议只留的那一项；其余挪到周末 */
  lighten?: { keepTaskId: ID; moveTaskIds: ID[] };
}

export interface CoachScores {
  structure: number;
  completeness: number;
  specificity: number;
  empathy: number;
}

export interface CoachSession {
  id: ID;
  scenarioId: string;
  title: string;
  messages: ChatMessage[];
  evaluation: {
    scores: CoachScores;
    overall: number;
    strengths: string[];
    improvements: string[];
    betterVersion?: string;
  };
  createdAt: string;
}

export interface Report {
  id: ID;
  goalId: ID;
  createdAt: string;
  from: string;
  to: string;
  /** 期间完成率：按原计划，包括后来被重新安排的任务 */
  completionRate: number;
  /** 整体进度与“当前计划此时应完成”，两者口径一致 */
  overallRate?: number;
  expectedRate: number;
  /** 期间采纳过的计划调整次数 */
  adjustedCount?: number;
  doneCount: number;
  totalCount: number;
  achievements: string[];
  obstacles: string[];
  gap: string;
  suggestions: string[];
  /** 这段时间复盘里的原话 */
  quotes?: { date: string; text: string }[];
}

export interface AppState {
  profile: Profile;
  memory: MemoryItem[];
  goals: Goal[];
  journals: JournalEntry[];
  habits: Habit[];
  insights: Insight[];
  coach: CoachSession[];
  reports: Report[];
  meta: {
    demo: boolean;
    lastScan?: string;
    /** 最近一次在聊天里改计划之前的任务快照，用于“撤销” */
    planUndo?: { at: string; summary: string[]; tasks: Record<ID, Task[]>; adjustmentIds: Record<ID, ID> };
  };
}

// ---------- 人生模拟器 ----------

export interface CareerOption {
  name: string;
  /** 第一年年薪（万元） */
  salary: number;
  /** 年均涨薪 % */
  growth: number;
  /** 涨薪波动 % */
  volatility: number;
  /** 每周工作小时 */
  hoursPerWeek: number;
  /** 每年失业/岗位变动概率 % */
  riskPerYear: number;
  /** 晚开始工作的年数（读书） */
  delayYears: number;
  /** 一次性成本（万元），例如学费 */
  upfrontCost: number;
  /** 成长性主观评分 1-5 */
  growthScore: number;
}

export interface CareerSimInput {
  kind: 'career';
  years: number;
  assets: number;
  /** 每月生活成本（万元） */
  monthlyExpense: number;
  /** 投资年化收益 % */
  investReturn: number;
  options: CareerOption[];
}

export interface HousingSimInput {
  kind: 'housing';
  years: number;
  assets: number;
  /** 万元 */
  price: number;
  downPaymentPct: number;
  /** 贷款利率 % */
  loanRate: number;
  loanYears: number;
  /** 房价年涨幅 % */
  appreciation: number;
  appreciationVol: number;
  /** 月租金（万元） */
  rent: number;
  rentGrowth: number;
  investReturn: number;
  /** 月收入（万元） */
  monthlyIncome: number;
}

export type SimInput = CareerSimInput | HousingSimInput;

export interface SimSeries {
  name: string;
  /** 每年净资产分位数，index 0 = 当前 */
  p10: number[];
  p50: number[];
  p90: number[];
  metrics: { label: string; value: string }[];
}

export interface SimResult {
  series: SimSeries[];
  dimensions?: { label: string; values: { text: string; score: number }[] }[];
  assumptions: string[];
  commentary: string[];
}
