// 用户数据的存取：把一个数据空间读成 AppState，改完后只把变化的行写回去。
// 业务代码仍然操作 AppState 对象，不需要关心表结构。

import type { AppState } from '../../src/lib/types.ts';
import { sql, tx } from './sqlite.ts';

type Kind = 'text' | 'num' | 'nnum' | 'int' | 'bool' | 'json';
type Col = [column: string, field: string, kind: Kind];
type Obj = Record<string, unknown>;
type Value = string | number | null;

interface Table {
  name: string;
  /** 主键列（不含 space_id） */
  key: string[];
  cols: Col[];
  /** 属于父对象、不在本表列里的字段（例如 goal.tasks），不进 extra */
  skip?: string[];
}

const T = {
  profiles: {
    name: 'profiles', key: [],
    cols: [
      ['name', 'name', 'text'], ['age', 'age', 'num'], ['occupation', 'occupation', 'text'], ['education', 'education', 'text'],
      ['years_exp', 'yearsExp', 'num'], ['skills', 'skills', 'json'], ['weekly_hours', 'weeklyHours', 'num'],
      ['annual_income', 'annualIncome', 'nnum'], ['assets', 'assets', 'nnum'], ['monthly_expense', 'monthlyExpense', 'nnum'],
      ['risk_preference', 'riskPreference', 'text'], ['priorities', 'priorities', 'json'],
      ['perm_use_journal', 'permissions.useJournal', 'bool'], ['perm_use_finance', 'permissions.useFinance', 'bool'], ['perm_proactive', 'permissions.proactive', 'bool'],
    ],
    skip: ['permissions'],
  },
  goals: {
    name: 'goals', key: ['id'],
    cols: [
      ['id', 'id', 'text'], ['sort', '#sort', 'int'], ['title', 'title', 'text'], ['why', 'why', 'text'], ['horizon', 'horizon', 'text'],
      ['deadline', 'deadline', 'text'], ['deadline_type', 'deadlineType', 'text'], ['status', 'status', 'text'], ['weekly_hours', 'weeklyHours', 'num'],
      ['created_at', 'createdAt', 'text'], ['feasibility', 'feasibility', 'json'], ['keywords', 'keywords', 'json'],
    ],
    skip: ['milestones', 'tasks', 'adjustments'],
  },
  milestones: {
    name: 'milestones', key: ['id'],
    cols: [['goal_id', '#parent', 'text'], ['id', 'id', 'text'], ['sort', '#sort', 'int'], ['title', 'title', 'text'], ['level', 'level', 'text'], ['start_date', 'start', 'text'], ['end_date', 'end', 'text']],
  },
  tasks: {
    name: 'tasks', key: ['id'],
    cols: [
      ['goal_id', '#parent', 'text'], ['id', 'id', 'text'], ['sort', '#sort', 'int'], ['milestone_id', 'milestoneId', 'text'], ['title', 'title', 'text'],
      ['due', 'due', 'text'], ['estimate_hours', 'estimateHours', 'num'], ['status', 'status', 'text'], ['done_at', 'doneAt', 'text'],
      ['evidence', 'evidence', 'text'], ['reason', 'reason', 'text'], ['reason_note', 'reasonNote', 'text'], ['rescheduled', 'rescheduled', 'bool'], ['dropped', 'dropped', 'bool'],
    ],
    skip: ['goalId'],
  },
  adjustments: {
    name: 'adjustments', key: ['id'],
    cols: [
      ['goal_id', '#parent', 'text'], ['id', 'id', 'text'], ['sort', '#sort', 'int'], ['created_at', 'createdAt', 'text'], ['trigger', 'trigger', 'text'],
      ['cause', 'diagnosis.cause', 'text'], ['diagnosis', 'diagnosis', 'json'], ['proposal', 'proposal', 'json'], ['status', 'status', 'text'],
    ],
  },
  habits: {
    name: 'habits', key: ['id'],
    cols: [['id', 'id', 'text'], ['sort', '#sort', 'int'], ['title', 'title', 'text'], ['cue', 'cue', 'text'], ['target', 'target', 'text'], ['goal_id', 'goalId', 'text'], ['created_at', 'createdAt', 'text'], ['redesigns', 'redesigns', 'json']],
    skip: ['logs'],
  },
  habit_logs: {
    name: 'habit_logs', key: ['habit_id', 'date'],
    cols: [['habit_id', '#parent', 'text'], ['date', 'date', 'text'], ['sort', '#sort', 'int'], ['done', 'done', 'bool'], ['value', 'value', 'text'], ['note', 'note', 'text'], ['source', 'source', 'text'], ['journal_id', 'journalId', 'text']],
  },
  journals: {
    name: 'journals', key: ['id'],
    cols: [
      ['id', 'id', 'text'], ['sort', '#sort', 'int'], ['date', 'date', 'text'], ['summary', 'summary', 'text'], ['mood', 'mood', 'num'], ['mood_label', 'moodLabel', 'text'],
      ['stress', 'stress', 'num'], ['stress_sources', 'stressSources', 'json'], ['sleep', 'sleep', 'json'], ['events', 'events', 'json'], ['messages', 'messages', 'json'],
      ['task_updates', 'taskUpdates', 'json'], ['habit_updates', 'habitUpdates', 'json'], ['memory_candidates', 'memoryCandidates', 'json'], ['tags', 'tags', 'json'],
    ],
  },
  memories: {
    name: 'memories', key: ['id'],
    cols: [['id', 'id', 'text'], ['sort', '#sort', 'int'], ['category', 'category', 'text'], ['content', 'content', 'text'], ['source', 'source', 'text'], ['source_id', 'sourceId', 'text'], ['created_at', 'createdAt', 'text'], ['ai_usable', 'aiUsable', 'bool']],
  },
  insights: {
    name: 'insights', key: ['id'],
    cols: [
      ['id', 'id', 'text'], ['sort', '#sort', 'int'], ['key', 'key', 'text'], ['kind', 'kind', 'text'], ['severity', 'severity', 'text'], ['title', 'title', 'text'], ['body', 'body', 'text'],
      ['evidence', 'evidence', 'json'], ['action', 'action', 'json'], ['created_at', 'createdAt', 'text'], ['updated_at', 'updatedAt', 'text'], ['status', 'status', 'text'],
    ],
  },
  reports: {
    name: 'reports', key: ['id'],
    cols: [
      ['id', 'id', 'text'], ['sort', '#sort', 'int'], ['goal_id', 'goalId', 'text'], ['created_at', 'createdAt', 'text'], ['from_date', 'from', 'text'], ['to_date', 'to', 'text'],
      ['completion_rate', 'completionRate', 'num'], ['overall_rate', 'overallRate', 'num'], ['expected_rate', 'expectedRate', 'num'], ['adjusted_count', 'adjustedCount', 'num'],
      ['done_count', 'doneCount', 'num'], ['total_count', 'totalCount', 'num'], ['achievements', 'achievements', 'json'], ['obstacles', 'obstacles', 'json'],
      ['gap', 'gap', 'text'], ['suggestions', 'suggestions', 'json'], ['quotes', 'quotes', 'json'],
    ],
  },
  coach_sessions: {
    name: 'coach_sessions', key: ['id'],
    cols: [['id', 'id', 'text'], ['sort', '#sort', 'int'], ['scenario_id', 'scenarioId', 'text'], ['title', 'title', 'text'], ['messages', 'messages', 'json'], ['evaluation', 'evaluation', 'json'], ['overall', 'evaluation.overall', 'num'], ['created_at', 'createdAt', 'text']],
  },
} satisfies Record<string, Table>;

/** 写入时父表在前；删除时反过来 */
const ORDER: Table[] = [T.profiles, T.goals, T.milestones, T.tasks, T.adjustments, T.habits, T.habit_logs, T.journals, T.memories, T.insights, T.reports, T.coach_sessions];

const get = (o: Obj, path: string): unknown => path.split('.').reduce<unknown>((v, k) => (v == null ? undefined : (v as Obj)[k]), o);
function set(o: Obj, path: string, v: unknown) {
  const ks = path.split('.');
  let cur = o;
  for (const k of ks.slice(0, -1)) cur = (cur[k] ??= {}) as Obj;
  cur[ks[ks.length - 1]] = v;
}

function encode(v: unknown, kind: Kind): Value {
  if (v === undefined || v === null) return null;
  switch (kind) {
    case 'json': return JSON.stringify(v);
    case 'bool': return v ? 1 : 0;
    case 'num': case 'nnum': case 'int': return typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0;
    default: return String(v);
  }
}

function decode(v: unknown, kind: Kind): unknown {
  if (v === null || v === undefined) return kind === 'nnum' ? null : undefined;
  switch (kind) {
    case 'json': return JSON.parse(String(v));
    case 'bool': return Number(v) !== 0;
    case 'num': case 'nnum': case 'int': return Number(v);
    default: return String(v);
  }
}

/** 对象 → 一行（列值数组，最后一列是 extra） */
function toRow(t: Table, o: Obj, sort: number, parent?: string): Value[] {
  const used = new Set<string>(t.skip || []);
  const row = t.cols.map(([, field, kind]) => {
    if (field === '#sort') return sort;
    if (field === '#parent') return parent ?? null;
    used.add(field.split('.')[0]);
    return encode(get(o, field), kind);
  });
  const extra: Obj = {};
  for (const [k, v] of Object.entries(o)) if (!used.has(k) && v !== undefined) extra[k] = v;
  // permissions 这类拆进多列的对象里如果有新字段，也放进 extra
  for (const [, field] of t.cols) {
    const top = field.split('.')[0];
    if (field.includes('.') && (t.skip || []).includes(top)) {
      const obj = o[top] as Obj | undefined;
      const known = t.cols.filter(([, f]) => f.startsWith(top + '.')).map(([, f]) => f.slice(top.length + 1));
      for (const [k, v] of Object.entries(obj || {})) if (!known.includes(k)) ((extra[top] ??= {}) as Obj)[k] = v;
    }
  }
  row.push(Object.keys(extra).length ? JSON.stringify(extra) : null);
  return row;
}

function fromRow(t: Table, r: Obj): Obj {
  const o: Obj = r.extra ? JSON.parse(String(r.extra)) : {};
  for (const [column, field, kind] of t.cols) {
    if (field.startsWith('#')) continue;
    const v = decode(r[column], kind);
    if (v !== undefined && !(field.includes('.') && !(t.skip || []).includes(field.split('.')[0]))) set(o, field, v);
  }
  return o;
}

type Rows = Map<string, Value[]>;
type Snapshot = Record<string, Rows>;

function rowsOf(state: AppState): Snapshot {
  const out: Snapshot = Object.fromEntries(ORDER.map((t) => [t.name, new Map()]));
  const add = (t: Table, o: Obj, i: number, parent?: string) => {
    const row = toRow(t, o, i, parent);
    const key = t.key.map((k) => row[t.cols.findIndex(([c]) => c === k)]).join('\u0000');
    out[t.name].set(key, row);
  };
  add(T.profiles, state.profile as unknown as Obj, 0);
  state.goals.forEach((g, i) => {
    add(T.goals, g as unknown as Obj, i);
    g.milestones.forEach((m, j) => add(T.milestones, m as unknown as Obj, j, g.id));
    g.tasks.forEach((x, j) => add(T.tasks, x as unknown as Obj, j, g.id));
    g.adjustments.forEach((a, j) => add(T.adjustments, a as unknown as Obj, j, g.id));
  });
  state.habits.forEach((h, i) => {
    add(T.habits, h as unknown as Obj, i);
    // 同一天只保留最后一条
    h.logs.forEach((l, j) => add(T.habit_logs, l as unknown as Obj, j, h.id));
  });
  state.journals.forEach((x, i) => add(T.journals, x as unknown as Obj, i));
  state.memory.forEach((x, i) => add(T.memories, x as unknown as Obj, i));
  state.insights.forEach((x, i) => add(T.insights, x as unknown as Obj, i));
  state.reports.forEach((x, i) => add(T.reports, x as unknown as Obj, i));
  state.coach.forEach((x, i) => add(T.coach_sessions, x as unknown as Obj, i));
  return out;
}

const stmts = new Map<string, ReturnType<ReturnType<typeof sql>['prepare']>>();
function stmt(text: string) {
  let s = stmts.get(text);
  if (!s) stmts.set(text, (s = sql().prepare(text)));
  return s;
}

function select(t: Table, spaceId: string): Obj[] {
  return stmt(`SELECT * FROM ${t.name} WHERE space_id = ?${t.key.length ? ' ORDER BY sort' : ''}`).all(spaceId) as Obj[];
}

/** 打开的数据空间：state 给业务代码用，snapshot 记录库里现在的样子 */
export interface Loaded {
  spaceId: string;
  kind: 'main' | 'demo';
  state: AppState;
  snapshot: Snapshot;
  meta: { lastScan: string | null; planUndo: string | null };
}

export function loadSpace(spaceId: string, emptyState: () => AppState): Loaded {
  const sp = stmt('SELECT kind, last_scan, plan_undo FROM spaces WHERE id = ?').get(spaceId) as { kind: 'main' | 'demo'; last_scan: string | null; plan_undo: string | null };
  const state = emptyState();
  const prof = select(T.profiles, spaceId)[0];
  if (prof) state.profile = { ...state.profile, ...(fromRow(T.profiles, prof) as unknown as AppState['profile']) };

  const byParent = (t: Table) => {
    const m = new Map<string, Obj[]>();
    for (const r of select(t, spaceId)) {
      const p = String(r[t.cols.find(([, f]) => f === '#parent')![0]]);
      const list = m.get(p) || [];
      list.push({ ...fromRow(t, r), ...(t === T.tasks ? { goalId: p } : {}) });
      m.set(p, list);
    }
    return m;
  };
  const ms = byParent(T.milestones), ts = byParent(T.tasks), adjs = byParent(T.adjustments), logs = byParent(T.habit_logs);
  state.goals = select(T.goals, spaceId).map((r) => {
    const g = fromRow(T.goals, r);
    return { ...g, milestones: ms.get(String(g.id)) || [], tasks: ts.get(String(g.id)) || [], adjustments: adjs.get(String(g.id)) || [] } as unknown as AppState['goals'][number];
  });
  state.habits = select(T.habits, spaceId).map((r) => {
    const h = fromRow(T.habits, r);
    return { redesigns: [], ...h, logs: logs.get(String(h.id)) || [] } as unknown as AppState['habits'][number];
  });
  state.journals = select(T.journals, spaceId).map((r) => fromRow(T.journals, r)) as unknown as AppState['journals'];
  state.memory = select(T.memories, spaceId).map((r) => fromRow(T.memories, r)) as unknown as AppState['memory'];
  state.insights = select(T.insights, spaceId).map((r) => fromRow(T.insights, r)) as unknown as AppState['insights'];
  state.reports = select(T.reports, spaceId).map((r) => fromRow(T.reports, r)) as unknown as AppState['reports'];
  state.coach = select(T.coach_sessions, spaceId).map((r) => fromRow(T.coach_sessions, r)) as unknown as AppState['coach'];
  state.meta = {
    demo: sp.kind === 'demo',
    ...(sp.last_scan ? { lastScan: sp.last_scan } : {}),
    ...(sp.plan_undo ? { planUndo: JSON.parse(sp.plan_undo) } : {}),
  };
  return { spaceId, kind: sp.kind, state, snapshot: rowsOf(state), meta: { lastScan: sp.last_scan, planUndo: sp.plan_undo } };
}

/** 把改动写回库：只写变化的行，删掉已经不存在的行。返回写了多少行 */
export function saveSpace(l: Loaded): number {
  const next = rowsOf(l.state);
  const lastScan = l.state.meta.lastScan ?? null;
  const planUndo = l.state.meta.planUndo ? JSON.stringify(l.state.meta.planUndo) : null;
  let n = 0;
  tx(sql(), () => {
    for (const t of [...ORDER].reverse()) {
      const before = l.snapshot[t.name];
      const after = next[t.name];
      const where = ['space_id', ...t.key].map((k) => `${k} = ?`).join(' AND ');
      for (const [key, row] of before) {
        if (after.has(key)) continue;
        stmt(`DELETE FROM ${t.name} WHERE ${where}`).run(l.spaceId, ...t.key.map((k) => row[t.cols.findIndex(([c]) => c === k)]));
        n++;
      }
    }
    for (const t of ORDER) {
      const before = l.snapshot[t.name];
      const cols = ['space_id', ...t.cols.map(([c]) => c), 'extra'];
      const conflict = ['space_id', ...t.key].join(', ');
      const updates = cols.filter((c) => !['space_id', ...t.key].includes(c)).map((c) => `${c} = excluded.${c}`).join(', ');
      const text = `INSERT INTO ${t.name} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ON CONFLICT(${conflict}) DO UPDATE SET ${updates}`;
      for (const [key, row] of next[t.name]) {
        const old = before.get(key);
        if (old && old.length === row.length && old.every((v, i) => v === row[i])) continue;
        stmt(text).run(l.spaceId, ...row);
        n++;
      }
    }
    if (lastScan !== l.meta.lastScan || planUndo !== l.meta.planUndo || n) {
      stmt('UPDATE spaces SET last_scan = ?, plan_undo = ?, updated_at = ? WHERE id = ?').run(lastScan, planUndo, new Date().toISOString(), l.spaceId);
    }
  });
  l.snapshot = next;
  l.meta = { lastScan, planUndo };
  return n;
}

/** 清空一个数据空间（保留空间本身） */
export function clearSpace(spaceId: string) {
  tx(sql(), () => {
    for (const t of [...ORDER].reverse()) stmt(`DELETE FROM ${t.name} WHERE space_id = ?`).run(spaceId);
    stmt('DELETE FROM plan_changes WHERE space_id = ?').run(spaceId);
    stmt('DELETE FROM chat_drafts WHERE space_id = ?').run(spaceId);
    stmt('UPDATE spaces SET last_scan = NULL, plan_undo = NULL, updated_at = ? WHERE id = ?').run(new Date().toISOString(), spaceId);
  });
}
