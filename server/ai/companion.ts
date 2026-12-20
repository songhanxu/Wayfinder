import type { BlockReason, ChatMessage, Habit } from '../../src/lib/types.ts';
import { today } from '../../src/lib/date.ts';
import { db, save, uid, userContext } from '../db.ts';
import { chatWithTools, llmInfo, type ChatTool, type GenerateJSON } from '../llm.ts';
import { planGoal, type GoalInput } from './goal.ts';
import { applyPlanOps, planText, undoPlan, type PlanOp } from './replan.ts';

const system = `你是路书，陪用户聊日常、复盘生活、整理日记，也能帮用户管理目标、习惯和计划。
自然回应用户当下想聊的事。需要了解用户数据时用工具查询。只有用户明确委托操作时才写入，分享经历本身不等于打卡。对象或必要信息不明确时先问清楚。根据工具的实际结果回答。`;

// 工具声明与执行前校验共用同一份参数定义。
type Schema = {
  type: string; properties?: Record<string, Schema>; required?: string[]; additionalProperties?: false;
  items?: Schema; minItems?: number; maxItems?: number; enum?: string[]; format?: string;
  minLength?: number; maxLength?: number; minimum?: number; maximum?: number;
};
const object = (properties: Record<string, Schema>, required: string[] = []): Schema =>
  ({ type: 'object', properties, required, additionalProperties: false });
const text = (maxLength = 100): Schema => ({ type: 'string', minLength: 1, maxLength });
const dateField = { ...text(10), format: 'date' };
const reason = { ...text(), enum: ['no_time', 'too_hard', 'unwilling', 'unexpected', 'other'] };
const habit = { title: text(), cue: text(), target: text() };
const goal = {
  title: text(200), why: text(500), deadline: dateField, deadlineType: { ...text(), enum: ['fixed', 'flexible'] },
  weeklyHours: { type: 'number', minimum: 1, maximum: 40 },
};
const operation = object({
  op: { ...text(), enum: ['move','shift','drop','edit','add'] }, taskId: text(), goalId: text(),
  title: text(200), due: dateField, from: dateField, to: dateField,
  days: { type: 'integer', minimum: -14, maximum: 28 }, estimateHours: { type: 'number', minimum: 0.5, maximum: 8 },
}, ['op']);

function tool(name: string, description: string, parameters: Schema): ChatTool {
  return { type: 'function', function: { name, description, parameters } };
}
const tools = [
  tool('get_plan', '查询当前用户的目标、近期任务、习惯、打卡状态和对应 ID。', object({})),
  tool('create_habit', '创建习惯，cue 为触发场景，target 为达成标准。', object(habit, ['title'])),
  tool('update_habit', '按 ID 修改已有习惯，只传需要更新的字段。', object({ id: text(), ...habit }, ['id'])),
  tool('create_goal', '创建目标并生成计划。需要目标和未来截止日，deadlineType 为固定或可调整。', object(goal, ['title','deadline','deadlineType'])),
  tool('update_goal', '按 ID 修改已有目标，只传需要更新的字段。', object({ id: text(), ...goal }, ['id'])),
  tool('check_in', '给用户指定的习惯或任务打卡，done 表示是否完成，value 可记录时间或数量。', object({
    kind: { ...text(), enum: ['habit','task'] }, id: text(), done: { type: 'boolean' }, value: text(30), reason,
  }, ['kind','id','done'])),
  tool('replan', '批量调整计划。move 需 taskId 和 due；drop 需 taskId；edit 需 taskId 与 title 或 estimateHours；add 需 goalId、title 和 due；shift 需 goalId 和 days，可限定 from、to。拆分用 edit 加 add。', object({
    operations: { type: 'array', items: operation, minItems: 1, maxItems: 20 }, why: text(120), reason,
  }, ['operations'])),
  tool('undo_plan', '撤销最近一次可撤销的计划调整。', object({})),
];

function valid(schema: Schema, value: unknown): boolean {
  switch (schema.type) {
    case 'object': {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
      const fields = schema.properties!;
      return schema.required!.every(k => Object.hasOwn(value, k)) &&
        Object.entries(value).every(([k, v]) => Object.hasOwn(fields, k) && valid(fields[k], v));
    }
    case 'array': return Array.isArray(value) && value.length >= schema.minItems! && value.length <= schema.maxItems!
      && value.every(item => valid(schema.items!, item));
    case 'string': {
      if (typeof value !== 'string' || !value.trim() || value.length > schema.maxLength!) return false;
      if (schema.format === 'date') {
        const d = new Date(value);
        return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
      }
      return !schema.enum || schema.enum.includes(value);
    }
    case 'boolean': return typeof value === 'boolean';
    case 'number':
    case 'integer': return typeof value === 'number' && value >= schema.minimum! && value <= schema.maximum!
      && (schema.type !== 'integer' || Number.isInteger(value));
    default: return false;
  }
}

function validOperation(op: PlanOp): boolean {
  const goals = db().goals.filter(g => g.status === 'active');
  if (op.op === 'shift' || op.op === 'add') {
    if (!goals.some(g => g.id === op.goalId)) return false;
    return op.op === 'add' ? !!op.title && !!op.due : !!op.days && (!op.from || !op.to || op.from <= op.to);
  }
  if (!goals.some(g => g.tasks.some(t => t.id === op.taskId && t.status === 'todo' && !t.rescheduled))) return false;
  if (op.op === 'move') return !!op.due;
  return op.op === 'drop' || !!op.title || !!op.estimateHours;
}

async function execute(name: string, raw: unknown, date: string, generateJSON: GenerateJSON) {
  const spec = tools.find(t => t.function.name === name);
  if (!spec || !valid(spec.function.parameters as Schema, raw)) return { error: '工具或参数无效' };
  const s = db();
  const active = s.goals.filter(g => g.status === 'active');
  switch (name) {
    case 'get_plan':
      return {
        plan: planText(date),
        habits: s.habits.map(({id,title,cue,target,logs}) => ({id,title,cue,target,log:logs.find(l => l.date === date)})),
        goals: active.map(({id,title,weeklyHours,tasks}) => ({id,title,weeklyHours,completed:tasks.filter(t => t.doneAt === date).map(t => t.title)})),
        profile: s.profile.permissions.useJournal ? userContext() : undefined,
      };
    case 'create_habit':
    case 'update_habit': {
      const {id, ...fields} = raw as Partial<Pick<Habit,'title'|'cue'|'target'|'id'>>;
      if (fields.title) fields.title = fields.title.trim();
      const existing = s.habits.find(h => h.title === fields.title && h.id !== id);
      if (existing) return { error: '习惯已存在', id: existing.id };
      if (name === 'create_habit') {
        const h: Habit = { id: uid('h_'), title: fields.title!, cue: fields.cue ?? '', target: fields.target ?? '', createdAt: date, logs: [], redesigns: [] };
        s.habits.push(h);
        save();
        return { id: h.id, title: h.title };
      }
      const h = s.habits.find(h => h.id === id);
      if (!h || !Object.keys(fields).length) return { error: '找不到习惯或缺少修改内容' };
      Object.assign(h, fields);
      save();
      return { id, ...fields };
    }
    case 'create_goal':
    case 'update_goal': {
      const { id, ...fields } = raw as Partial<GoalInput> & { id?: string };
      if (fields.deadline && fields.deadline <= today()) return { error: '截止日须为未来日期' };
      if (fields.title) fields.title = fields.title.trim();
      const existing = active.find(g => g.title === fields.title && g.id !== id);
      if (existing) return { error: '目标已存在', id: existing.id };
      if (name === 'create_goal') {
        const g = await planGoal(fields as GoalInput, s.profile, generateJSON);
        s.goals.unshift(g);
        save();
        return { id: g.id, title: g.title, deadline: g.deadline, tasks: g.tasks.length };
      }
      const g = active.find(g => g.id === id);
      if (!g || !Object.keys(fields).length) return { error: '找不到目标或缺少修改内容' };
      Object.assign(g, fields);
      save();
      return { id, ...fields };
    }
    case 'check_in': {
      const { kind,id,done,value,reason } = raw as { kind: string; id: string; done: boolean; value?: string; reason?: BlockReason };
      if (kind === 'habit') {
        const h = s.habits.find(h => h.id === id);
        if (!h) return { error: '习惯不存在' };
        if (h.logs.some(l => l.date === date && l.source !== 'journal')) return { error: '已有手动记录，未覆盖' };
        h.logs = h.logs.filter(l => l.date !== date);
        h.logs.push({ date, done, value, source: 'journal' });
        h.logs.sort((a,b) => a.date.localeCompare(b.date));
      } else {
        const task = active.flatMap(g => g.tasks).find(t => t.id === id && !t.rescheduled && t.status === 'todo');
        if (!task) return { error: '找不到待办任务' };
        if (done) Object.assign(task, {status:'done',doneAt:date,reason:undefined,reasonNote:undefined});
        else task.reason = reason ?? 'other';
      }
      save();
      return { id,date,done };
    }
    case 'replan': {
      const {operations, why, reason} = raw as {operations: PlanOp[]; why?: string; reason?: BlockReason};
      if (!operations.every(validOperation)) return { error: '操作参数不完整或目标、任务不可用' };
      return { changes: applyPlanOps(operations, date, why, reason) };
    }
    case 'undo_plan': return { reversed: undoPlan() };
  }
}

export async function companionReply(messages: ChatMessage[], date = today()): Promise<string> {
  return chatWithTools([
    { role: 'system', content: `${system}\n今天是${today()}，复盘日期为${date}，当前模型为${llmInfo.model}。` },
    ...messages.map(({role,content}) => ({role,content})),
  ], tools, (name, args, generateJSON) => execute(name, args, date, generateJSON));
}
