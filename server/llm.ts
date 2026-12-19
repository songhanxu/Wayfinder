// OpenAI 兼容的大模型客户端（DeepSeek / 混元 / OpenAI 等均可）。
// 未配置 LLM_API_KEY 时，各 AI 能力会退回到本地规则引擎，保证可离线演示。

import { production } from './env.ts';
import { aiStatus, reserveAI } from './ai-access.ts';
import { requestUserId } from './db.ts';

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

export function canChat() {
  if (!llmEnabled) return false;
  const user = requestUserId();
  return user ? aiStatus(user).enabled : !production;
}

export async function chat(messages: LLMMessage[], opts: { json?: boolean; temperature?: number } = {}): Promise<string> {
  if (!llmEnabled) throw new Error('LLM not configured');
  const finish = reserveAI();
  if (!finish && (requestUserId() || production)) throw new Error('云端 AI 未授权、繁忙或已达限额');
  let tokens = 0;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
      body: JSON.stringify({
        model: MODEL,
        messages,
        max_tokens: 4096,
        temperature: opts.temperature ?? 0.6,
        ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
    const data = (await res.json()) as { usage?: { total_tokens?: number }; choices: { message: { content: string } }[] };
    tokens = data.usage?.total_tokens ?? 0;
    return data.choices[0]?.message?.content ?? '';
  } finally {
    clearTimeout(timer);
    finish?.(tokens);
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
