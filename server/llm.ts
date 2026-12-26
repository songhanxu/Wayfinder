// OpenAI 兼容的大模型客户端（DeepSeek / 混元 / OpenAI 等均可）。
// 复盘聊天直接使用工具调用。其他结构化生成任务可自行选择离线降级。

import { readCompletion, type Progress } from './ai/stream.ts';
import { production } from './env.ts';
import { aiStatus, reserveAI } from './ai-access.ts';
import { requestUserId } from './db.ts';
import { languageInstruction } from './i18n.ts';

const API_KEY = process.env.LLM_API_KEY || '';
const BASE_URL = (process.env.LLM_BASE_URL || 'https://api.deepseek.com/v1').replace(/\/$/, '');
const MODEL = process.env.LLM_MODEL || 'deepseek-chat';
const TIMEOUT_MS = Number(process.env.LLM_TIMEOUT_MS || 60000);

export const llmEnabled = Boolean(API_KEY);
export const llmInfo = { enabled: llmEnabled, model: llmEnabled ? MODEL : null };

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

function canChat() {
  if (!llmEnabled) return false;
  const user = requestUserId();
  return user ? aiStatus(user).enabled : !production;
}

interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface ChatTool {
  type: 'function';
  function: { name: string; description: string; parameters: object };
}

type ModelReply = { content: string | null; tool_calls?: ToolCall[]; reasoning_content?: string };
type Turn = LLMMessage | (ModelReply & { role: 'assistant' }) | { role: 'tool'; tool_call_id: string; content: string };

type CompletionOptions = { emit?:Progress; json?: boolean; temperature?: number; tools?: ChatTool[] };

function openTurn() {
  if (!llmEnabled) throw new Error('LLM not configured');
  const finish = reserveAI();
  if (!finish && (requestUserId() || production)) throw new Error('云端 AI 未授权、繁忙或已达限额');
  let tokens = 0;
  return {
    async complete(messages: Turn[], opts: CompletionOptions) {
      return completion(messages, opts, usage => { tokens += usage; });
    },
    close() { finish?.(tokens); },
  };
}

async function completion(messages: Turn[], opts: CompletionOptions, record: (tokens: number) => void): Promise<ModelReply> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const user=requestUserId();
    if (user && !aiStatus(user).aiConsent) throw new Error('AI consent withdrawn');
    const langHint = languageInstruction();
    const localizedMessages = langHint
      ? messages.map((m, idx) => (idx === 0 && m.role === 'system' ? { ...m, content: m.content + langHint } : m))
      : messages;
    const res = await fetch(`${BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
      body: JSON.stringify({
        model: MODEL,
        messages: localizedMessages,
        max_tokens: 4096,
        ...(opts.emit ? {stream:true,stream_options:{include_usage:true}} : {}),
        ...(opts.tools ? { tools: opts.tools, tool_choice: 'auto' } : {}),
        temperature: opts.temperature ?? 0.6,
        ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
    if (opts.emit && res.headers.get('content-type')?.includes('text/event-stream'))
      return await readCompletion(res,opts.emit,record);
    const data = (await res.json()) as { usage?: { total_tokens?: number }; choices: { message: ModelReply }[] };
    const tokens = data.usage?.total_tokens;
    if (typeof tokens === 'number' && Number.isSafeInteger(tokens) && tokens > 0) record(tokens);
    const reply = data.choices[0]?.message;
    if (!reply) throw new Error('Empty completion');
    return reply;
  } finally {
    clearTimeout(timer);
  }
}

export async function chat(messages: LLMMessage[], opts: { json?: boolean; temperature?: number } = {}): Promise<string> {
  const turn = openTurn();
  try { return (await turn.complete(messages, opts)).content ?? ''; }
  finally { turn.close(); }
}

/** 保留模型的原始角色和工具调用关联。工具结果只用于当前回合，不写入用户聊天记录。 */
export type GenerateJSON = <T>(system: string, user: string) => Promise<T | null>;

export async function chatWithTools(
  history: LLMMessage[], tools: ChatTool[], execute: (name: string, args: unknown, generateJSON: GenerateJSON) => Promise<unknown>, emit?: Progress,
): Promise<string> {
  const turns: Turn[] = [...history];
  const seen = new Set<string>();
  const turn = openTurn();
  const generateJSON: GenerateJSON = async (system, user) => {
    const response = await turn.complete([
      { role: 'system', content: system + '\n只输出 JSON 对象。' },
      { role: 'user', content: user },
    ], { json: true, temperature: 0.4 });
    return JSON.parse(response.content ?? '');
  };
  try {
    for (let round = 0; round < 6; round++) {
      emit?.({type:'status',text:round?'正在整理结果…':'正在理解你的问题…'});
      const reply = await turn.complete(turns, { tools, emit });
      const calls = reply.tool_calls;
      if (!calls?.length) {
        if (typeof reply.content !== 'string' || !reply.content.trim()) throw new Error('Empty completion');
        return reply.content.trim();
      }
      if (!Array.isArray(calls) || calls.length + seen.size > 20 || round === 5) throw new Error('Tool limit');
      for (const call of calls) {
        if (!call.id || seen.has(call.id) || call.type !== 'function' || !call.function) throw new Error('Invalid tool call');
        seen.add(call.id);
      }
      turns.push({ ...reply, role: 'assistant' });
      for (const call of calls) {
        const { name, arguments: raw } = call.function;
        let args: unknown;
        try { args = JSON.parse(raw); } catch { args = null; }
        const result = await execute(name, args, generateJSON);
        turns.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
      }
    }
    throw new Error('Tool limit');
  } finally {
    turn.close();
  }
}

/** 让模型输出 JSON；解析失败或未配置时返回 null，由调用方使用规则引擎兜底 */
export async function chatJSON<T>(system: string, user: string): Promise<T | null> {
  if (!canChat()) return null;
  try {
    const raw = await chat(
      [
        { role: 'system', content: system + '\n只输出一个合法的 JSON 对象，不要输出任何其他文字。' },
        { role: 'user', content: user },
      ],
      { json: true, temperature: 0.4 },
    );
    const text = raw.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '');
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    return JSON.parse(text.slice(start, end + 1)) as T;
  } catch (err) {
    console.warn('[llm] JSON 调用失败，使用规则引擎兜底：', (err as Error).message);
    return null;
  }
}

export async function chatText(messages: LLMMessage[]): Promise<string | null> {
  if (!canChat()) return null;
  try {
    return (await chat(messages, { temperature: 0.8 })).trim();
  } catch (err) {
    console.warn('[llm] 对话调用失败，使用规则引擎兜底：', (err as Error).message);
    return null;
  }
}
