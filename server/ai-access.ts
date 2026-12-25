import { provider, limit } from './env.ts';
import { requestUserId } from './db.ts';
import { sql, tx } from './store/sqlite.ts';
import { getUser, PRIVACY_VERSION } from './store/accounts.ts';
import { today } from '../src/lib/date.ts';

const guest = limit('AI_GUEST_DAILY', 5);
const member = limit('AI_MEMBER_DAILY', 30);
const total = limit('AI_TOTAL_DAILY', 500);
const tokenBudget = limit('AI_TOTAL_TOKENS', 1000000);
const concurrency = limit('AI_CONCURRENCY', 4);
const consent = JSON.stringify([PRIVACY_VERSION, provider, process.env.LLM_BASE_URL, process.env.LLM_MODEL]);
const busy = new Set<string>();

export function setAIConsent(id: string, enabled: boolean) {
  sql().prepare('UPDATE users SET ai_consent=?, ai_consent_at=? WHERE id=?')
    .run(enabled ? consent : 'declined:' + consent, new Date().toISOString(), id);
}

function usage(day: string, id: string) {
  const row = sql().prepare('SELECT calls,tokens FROM ai_usage WHERE day=? AND scope=?').get(day,id) as
    { calls: number; tokens: number } | undefined;
  return row ?? { calls: 0, tokens: 0 };
}

export function aiStatus(id: string) {
  const user = getUser(id);
  const isAdmin = user?.role === 'admin';
  const day = today();
  const available = Boolean(process.env.LLM_API_KEY && provider);
  const choice = sql().prepare('SELECT ai_consent FROM users WHERE id=?').get(id)?.ai_consent;
  const allowed = Boolean(user?.privacyAcceptedAt && choice === consent);
  const aiDecided = allowed || choice === 'declined:' + consent;
  const global = usage(day,'*');
  const remaining = isAdmin
    ? null
    : (global.tokens >= tokenBudget ? 0 : Math.max(0, Math.min(
      (user?.anonymous ? guest : member) - usage(day,id).calls, total - global.calls)));
  return { aiDecided, aiAvailable: available, aiProvider: provider, aiConsent: allowed, aiRemaining: remaining, aiUnlimited: isAdmin,
    enabled: available && allowed && (isAdmin || (remaining ?? 0) > 0) };
}

// 在发出请求前同步预扣次数。失败也计次，避免第三方异常时无限重试。
export function reserveAI() {
  const id = requestUserId();
  if (!id || busy.has(id) || busy.size >= concurrency) return null;
  const user = getUser(id);
  const isAdmin = user?.role === 'admin';
  const day = today();
  const ok = tx(sql(), () => {
    if (!aiStatus(id).enabled) return false;
    const count = sql().prepare('INSERT INTO ai_usage(day,scope,calls) VALUES(?,?,1) ON CONFLICT(day,scope) DO UPDATE SET calls=calls+1');
    count.run(day,id);
    if (!isAdmin) count.run(day,'*');
    return true;
  });
  if (!ok) return null;
  busy.add(id);
  return (tokens: number) => {
    busy.delete(id);
    if (Number.isSafeInteger(tokens) && tokens > 0) {
      if (isAdmin) {
        sql().prepare('UPDATE ai_usage SET tokens=tokens+? WHERE day=? AND scope=?').run(tokens,day,id);
      } else {
        sql().prepare("UPDATE ai_usage SET tokens=tokens+? WHERE day=? AND scope IN (?, '*')").run(tokens,day,id);
      }
    }
  };
}
