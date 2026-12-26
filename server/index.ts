// HTTP API（Node 原生 http，无额外依赖）。开发时由 Vite 代理 /api。

import { duplicate, memoryCommand } from './ai/memory.ts';
import { decide, stage, lastChange, describe } from './ai/changes.ts';
import { rollPlans } from './ai/goal.ts';
import { production, provider } from './env.ts';
import { currentLocale, isEnglish, localizeError, withLocale } from './i18n.ts';
import { aiStatus, setAIConsent } from './ai-access.ts';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { resolve, extname, join } from 'node:path';
import type { ChatMessage, Habit, JournalEntry, MemoryItem, Profile, SimInput } from '../src/lib/types.ts';
import { addDays, diffDays, today, weekStart } from '../src/lib/date.ts';
import { spaceId, REVIEW_HISTORY_LIMIT, clearChatDraft, currentUserId, db, emptyState, enterDemo, exitDemo, getChatDraft, isDemo, now, replace, save, saveChatDraft, uid, withUser } from './db.ts';
import { type CodePurpose, hasPassword, issueRecoveryCode, recoverAccount, resetPasswordByIdentity, PRIVACY_VERSION, acceptPrivacy, addIdentity, bootstrapPasswordAccount, changePassword, createSession, createUser, defaultUserId, deleteUser, findOrCreateByIdentity, findUserByDevice, findUserByIdentity, getUser, issueCode, loginWithPassword, makeRegistered, normalizeIdentifier, listActiveUserIds, listIdentities, purgeExpired, resolveSession, revokeAllSessions, revokeSession, verifyCode } from './store/accounts.ts';
import { sendLoginCode, smsConfigured } from './sms.ts';
import { isEmailConfigured, sendEmailCode } from './email.ts';
import { verifyAppleIdentityToken } from './apple.ts';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { DB_FILE, sql, tx } from './store/sqlite.ts';
import { llmInfo } from './llm.ts';
import { goalProgress, planGoal, ruleSuggestions, suggestGoals } from './ai/goal.ts';
import { applyJournal, companionReply, extractJournal, lightenTomorrow, newJournalId, reviewOpening, reviewWrapUp, setTaskReason } from './ai/journal.ts';
import { applyPattern, findPatterns, goalFactors } from './ai/patterns.ts';
import { nextRun } from './ai/schedule.ts';
import { catchUp, applyRedesign, diagnose, makeReport, redesignHabit, resolveAdjustment, scan, setInsightStatus } from './ai/agent.ts';
import { coachReply, evaluate } from './ai/coach.ts';
import { simulate } from './ai/simulate.ts';
import { demoState } from './seed.ts';

const PORT = Number(process.env.PORT || 8787);
const AUTH_REQUIRED = production || process.env.AUTH_REQUIRED !== '0';
if (production && llmInfo.enabled && (!provider || (process.env.LLM_BASE_URL && !process.env.LLM_BASE_URL.startsWith('https://')))) {
  throw new Error('请配置云端 AI 服务商名称及 HTTPS 地址');
}
const SERVE_DIST = process.argv.includes('--serve-dist');
const DIST = resolve(process.cwd(), 'dist');
const LEGAL_DIR = resolve(process.cwd(), 'legal');
/** 官网（首页、我的记录）。和 App 用同一个域名 */
const SITE_DIR = resolve(process.cwd(), 'site');

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const notFound = (what: string) => new HttpError(404, `${what}不存在`);

/** 访客与已注册用户都有独立会话。 */
interface Auth {
  userId: string;
  token: string | null;
  ip: string;
  client: string;
}
type Handler = (ctx: { emit?: import('./ai/stream.ts').Progress; body: any; params: Record<string, string>; query: URLSearchParams; auth: Auth }) => unknown | Promise<unknown>;
const routes: { method: string; pattern: RegExp; keys: string[]; handler: Handler }[] = [];

function route(method: string, path: string, handler: Handler) {
  const keys: string[] = [];
  const pattern = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$');
  routes.push({ method, pattern, keys, handler });
}

const MAX_BODY = 2 * 1024 * 1024;

async function readBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, '请求体过大');
    chunks.push(c as Buffer);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, '请求体不是合法 JSON');
  }
}

const str = (v: unknown, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : '');
const messagesOf = (v: unknown, limit = 40): ChatMessage[] =>
  Array.isArray(v) ? v.filter((m) => m && (m.role === 'user' || m.role === 'assistant')).map((m) => ({ role: m.role, content: str(m.content, 4000), at: m.at })).slice(-limit) : [];
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

function goalOf(id: string) {
  const g = db().goals.find((x) => x.id === id);
  if (!g) throw notFound('目标');
  return g;
}

// ---------- 状态 ----------

route('GET', '/api/state', () => {
  rollPlans();
  catchUp();
  const enabled = aiStatus(currentUserId()).enabled;
  return { state: db(), llm: { enabled, model: enabled ? llmInfo.model : null }, today: today(), demo: isDemo() };
});

// 当前账户。登录接入后客户端用它判断是否已登录、绑定了哪些登录方式
route('GET', '/api/account', ({ auth }) => {
  const u = getUser(currentUserId())!;
  return {
  userId: currentUserId(),
  loggedIn: Boolean(auth.token) && !u.anonymous,
  role: u.role,
  ...aiStatus(u.id),
  anonymous: u.anonymous,
  privacyVersion: PRIVACY_VERSION,
  privacyAccepted: u.privacyAcceptedAt != null,
  authRequired: AUTH_REQUIRED,
  smsAvailable: smsConfigured || !production,
  emailAvailable: isEmailConfigured() || !production,
  appleAvailable: true,
  hasPassword: hasPassword(u.id),
  passwordRegistration: true,
  smsDevMode: !production && !smsConfigured,
  emailDevMode: !production && !isEmailConfigured(),
  identities: listIdentities(currentUserId()).map((i) => ({
    provider: i.provider,
    // 手机号、邮箱只露出前后几位；Apple 不暴露原始 sub
    identifier: i.provider === 'phone'
      ? i.identifier.replace(/^(\+\d{2}\d{3})\d+(\d{4})$/, '$1****$2')
      : i.provider === 'email'
        ? i.identifier.replace(/^(.).*(@.*)$/, '$1***$2')
        : i.provider === 'apple'
          ? 'Apple ID'
          : i.identifier,
    verified: Boolean(i.verifiedAt),
  })),
  };
});

function weekdays(value: unknown) {
  if (!Array.isArray(value) || !value.length || !value.every(d => Number.isInteger(d) && d >= 1 && d <= 7))
    throw new HttpError(400, '请至少选择一个有效星期');
  return [...new Set<number>(value)].sort();
}

route('PUT', '/api/profile', ({ body }) => {
  const s = db();
  const p = body as Partial<Profile>;
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  // 财务字段：传 null 或空表示“不填”，不传表示不修改
  const money = (v: unknown, d: number | null) => (v === undefined ? d : typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  s.profile = {
    ...s.profile,
    availableDays: p.availableDays === undefined ? s.profile.availableDays : weekdays(p.availableDays),
    timeWindow: p.timeWindow === undefined ? s.profile.timeWindow : str(p.timeWindow,40),
    awayUntil: p.awayUntil === undefined ? s.profile.awayUntil : isDate(p.awayUntil) ? p.awayUntil : undefined,
    name: p.name !== undefined ? str(p.name, 40) : s.profile.name,
    occupation: p.occupation !== undefined ? str(p.occupation, 60) : s.profile.occupation,
    education: p.education !== undefined ? str(p.education, 60) : s.profile.education,
    age: num(p.age, s.profile.age),
    yearsExp: num(p.yearsExp, s.profile.yearsExp),
    weeklyHours: num(p.weeklyHours, s.profile.weeklyHours),
    annualIncome: money(p.annualIncome, s.profile.annualIncome),
    assets: money(p.assets, s.profile.assets),
    monthlyExpense: money(p.monthlyExpense, s.profile.monthlyExpense),
    riskPreference: p.riskPreference && ['low', 'medium', 'high'].includes(p.riskPreference) ? p.riskPreference : s.profile.riskPreference,
    skills: Array.isArray(p.skills) ? p.skills.map((x) => str(x, 30)).filter(Boolean).slice(0, 20) : s.profile.skills,
    priorities: Array.isArray(p.priorities) ? p.priorities.map((x) => str(x, 30)).filter(Boolean).slice(0, 10) : s.profile.priorities,
    permissions: {
      useFinance: typeof p.permissions?.useFinance === 'boolean' ? p.permissions.useFinance : s.profile.permissions.useFinance,
      useJournal: typeof p.permissions?.useJournal === 'boolean' ? p.permissions.useJournal : s.profile.permissions.useJournal,
      proactive: typeof p.permissions?.proactive === 'boolean' ? p.permissions.proactive : s.profile.permissions.proactive,
    },
  };
  scan();
  save();
  return s.profile;
});

// 示例数据单独存放，退出后回到用户自己的数据
route('POST', '/api/demo', () => {
  enterDemo(demoState());
  scan();
  save();
  return { ok: true };
});

route('POST', '/api/demo/exit', () => {
  exitDemo();
  return { ok: true };
});

route('POST', '/api/reset', () => {
  sql().prepare('DELETE FROM plan_changes WHERE space_id=?').run(spaceId());
  sql().prepare('DELETE FROM chat_drafts WHERE space_id=?').run(spaceId());
  if (isDemo()) exitDemo();
  else replace(emptyState());
  return { ok: true };
});

route('GET', '/api/export', () => db());

// ---------- 登录：手机号 + 验证码 ----------

const CODE_MINUTES = 5;
/** 同一个 IP 一小时最多发 10 条、同一个手机号一天最多 10 条，防止被刷 */
const sendLog = new Map<string, number[]>();
function rateLimit(key: string, max: number, windowMs: number) {
  const nowMs = Date.now();
  const hits = (sendLog.get(key) || []).filter((t) => nowMs - t < windowMs);
  if (hits.length >= max) throw new HttpError(429, '发送次数太多了，请稍后再试');
  if (hits.length === 0 && sendLog.size > 10000) {
    for (const [k, times] of sendLog) if (times.at(-1)! < nowMs - 86400_000) sendLog.delete(k);
    if (sendLog.size > 10000) throw new HttpError(429, '请求过多，请稍后重试');
  }
  hits.push(nowMs);
  sendLog.set(key, hits);
}

function phoneOf(raw: unknown): string {
  const digits = String(raw || '').replace(/[\s-]/g, '').replace(/^\+?86/, '');
  if (!/^1[3-9]\d{9}$/.test(digits)) throw new HttpError(400, '请输入正确的 11 位中国大陆手机号');
  return normalizeIdentifier('phone', digits);
}

function emailOf(raw: unknown): string {
  const s = String(raw || '').trim().toLowerCase();
  if (s.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) throw new HttpError(400, '请输入正确的邮箱地址');
  return normalizeIdentifier('email', s);
}

function purposeOf(raw: unknown): CodePurpose {
  if (raw === 'bind' || raw === 'reset_password') return raw;
  return 'login';
}

function validPasswordOf(raw: unknown): string {
  const password = typeof raw === 'string' ? raw : '';
  if (password.trim().length < 8 || password.length > 128) throw new HttpError(400, '密码需为 8–128 位，首尾空格不计入最低长度');
  return password;
}

/**
 * 设备匿名账户：没登录也能用，每台设备各自一份数据，互相看不到。
 * 之后用手机号登录时，这个账户（和数据）直接升级成正式账户。
 */
route('POST', '/api/auth/anonymous', ({ body, auth }) => {
  rateLimit('guest:' + auth.ip, 120, 3600_000);
  const deviceId = body.deviceId || randomUUID();
  if (typeof deviceId !== 'string' || deviceId.length < 16 || deviceId.length > 200) throw new HttpError(400, '缺少设备标识');
  const hash = createHash('sha256').update('device:' + deviceId).digest('hex');
  const existing = findUserByDevice(hash);
  const u = existing ?? createUser({ anonymous: true, deviceHash: hash });
  const s = createSession(u.id);
  return { token: s.token, expiresAt: s.expiresAt, userId: u.id, created: !existing, deviceId };
});

/** 记录用户同意了隐私政策和用户协议 */
route('POST', '/api/account/privacy', ({ body }) => {
  if (String(body.version || '') !== PRIVACY_VERSION) throw new HttpError(400, '隐私政策版本不一致，请刷新后再试');
  acceptPrivacy(currentUserId(), PRIVACY_VERSION);
  return { ok: true, acceptedAt: new Date().toISOString() };
});

route('POST', '/api/account/ai', ({ body }) => {
  if (typeof body.enabled !== 'boolean' || body.version !== PRIVACY_VERSION ||
      (body.enabled && (!aiStatus(currentUserId()).aiAvailable || body.provider !== provider))) {
    throw new HttpError(400, '服务信息已更新，请刷新后确认');
  }
  setAIConsent(currentUserId(), body.enabled);
  return aiStatus(currentUserId());
});

/** 苹果审核用的测试账户：只对 REVIEW_PHONE 生效，验证码固定为 REVIEW_CODE */
const reviewPhone = process.env.REVIEW_PHONE ? normalizeIdentifier('phone', process.env.REVIEW_PHONE) : '';
const reviewCode = process.env.REVIEW_CODE || '';
const isReviewPhone = (phone: string) => Boolean(reviewPhone) && phone === reviewPhone;

route('POST', '/api/auth/sms/send', async ({ body, auth }) => {
  const phone = phoneOf(body.phone);
  const purpose = purposeOf(body.purpose);
  rateLimit('ip:' + auth.ip, 10, 3600_000);
  rateLimit('phone:' + phone, 10, 86400_000);
  if (purpose === 'bind') {
    const u = auth.token ? getUser(auth.userId) : null;
    if (!u || u.anonymous) throw new HttpError(403, '请先登录正式账号再绑定');
    const owner = findUserByIdentity('phone', phone);
    if (owner && owner.id !== u.id) throw new HttpError(409, '这个账号已经被绑定了');
  }
  if (purpose === 'reset_password') {
    const owner = findUserByIdentity('phone', phone);
    if (!owner) return { ok: true, cooldown: 60 };
  }
  // 审核用的号码不发短信，直接用固定的验证码
  if (purpose === 'login' && isReviewPhone(phone) && reviewCode) return { ok: true, cooldown: 60 };
  if (production && !smsConfigured) throw new HttpError(503, '短信服务尚未开通');
  const code = issueCode(phone, purpose);
  const r = await sendLoginCode(phone, code, CODE_MINUTES);
  return { ok: true, cooldown: 60, ...(r.dev ? { devCode: code } : {}) };
});

/**
 * 验证码登录：手机号已注册就登录；没注册就注册。
 * 过渡期：还没登录过的本机默认账户第一次用手机号登录时，直接把手机号绑到这个账户上，原来的数据都保留。
 */
route('POST', '/api/auth/sms/login', ({ body, auth }) => {
  const phone = phoneOf(body.phone);
  rateLimit('login:' + auth.ip, 60, 3600_000);
  const codeOK = isReviewPhone(phone) && reviewCode
    ? typeof body.code === 'string' && /^\d{6}$/.test(body.code) && body.code.length === reviewCode.length && timingSafeEqual(Buffer.from(body.code), Buffer.from(reviewCode))
    : verifyCode(phone, 'login', String(body.code || ''));
  if (!codeOK) throw new HttpError(400, '验证码不对或已过期');
  return tx(sql(), () => {
    let userId: string;
    let created = false;
    let claimed = false;
    const existing = findUserByIdentity('phone', phone);
    if (existing) {
      userId = existing.id;
    } else if (auth.token && getUser(auth.userId)?.anonymous && listIdentities(auth.userId).length === 0) {
      // 这台设备还处于未登录状态：把手机号绑上，原来的数据一起带过来
      addIdentity(auth.userId, 'phone', phone, { verified: true });
      userId = auth.userId;
      revokeAllSessions(userId);
      claimed = true;
    } else {
      const r = findOrCreateByIdentity('phone', phone);
      userId = r.user.id;
      created = r.created;
    }
    makeRegistered(userId);
    const s = createSession(userId, { client: auth.client, ip: auth.ip });
    return { token: s.token, expiresAt: s.expiresAt, userId, created, claimed };
  });
});

/** 手机号 + 验证码 + 密码注册：新手机号注册并设置密码（支持升级当前访客保留数据） */
route('POST', '/api/auth/sms/register', ({ body, auth }) => {
  const phone = phoneOf(body.phone);
  const password = validPasswordOf(body.password);
  rateLimit('sms-register:' + auth.ip, 20, 3600_000);
  if (findUserByIdentity('phone', phone)) throw new HttpError(409, '这个手机号已经注册过了，请直接登录');
  if (!verifyCode(phone, 'login', String(body.code || ''))) throw new HttpError(400, '验证码不对或已过期');
  return tx(sql(), () => {
    if (findUserByIdentity('phone', phone)) throw new HttpError(409, '这个手机号已经注册过了，请直接登录');
    let userId: string;
    let claimed = false;
    if (auth.token && getUser(auth.userId)?.anonymous && listIdentities(auth.userId).length === 0) {
      addIdentity(auth.userId, 'phone', phone, { password, verified: true });
      userId = auth.userId;
      revokeAllSessions(userId);
      claimed = true;
    } else {
      const user = createUser();
      addIdentity(user.id, 'phone', phone, { password, verified: true });
      acceptPrivacy(user.id, PRIVACY_VERSION);
      userId = user.id;
    }
    makeRegistered(userId);
    const s = createSession(userId, { client: auth.client, ip: auth.ip });
    return { token: s.token, expiresAt: s.expiresAt, userId, created: true, claimed };
  });
});

route('POST', '/api/auth/email/send', async ({ body, auth }) => {
  const email = emailOf(body.email);
  const purpose = purposeOf(body.purpose);
  rateLimit('ip:' + auth.ip, 10, 3600_000);
  rateLimit('email:' + email, 10, 86400_000);
  if (purpose === 'bind') {
    const u = auth.token ? getUser(auth.userId) : null;
    if (!u || u.anonymous) throw new HttpError(403, '请先登录正式账号再绑定');
    const owner = findUserByIdentity('email', email);
    if (owner && owner.id !== u.id) throw new HttpError(409, '这个账号已经被绑定了');
  }
  if (purpose === 'reset_password') {
    const owner = findUserByIdentity('email', email);
    if (!owner) return { ok: true, cooldown: 60 };
  }
  if (production && !isEmailConfigured()) throw new HttpError(503, '邮件服务尚未开通');
  const code = issueCode(email, purpose);
  const r = await sendEmailCode(email, code, CODE_MINUTES, purpose, currentLocale());
  return { ok: true, cooldown: 60, ...(r.dev ? { devCode: code } : {}) };
});

/** 邮箱 + 验证码 + 密码注册（支持升级当前访客保留数据） */
route('POST', '/api/auth/email/register', ({ body, auth }) => {
  const email = emailOf(body.email);
  const password = validPasswordOf(body.password);
  rateLimit('email-register:' + auth.ip, 20, 3600_000);
  if (findUserByIdentity('email', email)) throw new HttpError(409, '这个邮箱已经注册过了，请直接登录');
  if (!verifyCode(email, 'login', String(body.code || ''))) throw new HttpError(400, '验证码不对或已过期');
  return tx(sql(), () => {
    if (findUserByIdentity('email', email)) throw new HttpError(409, '这个邮箱已经注册过了，请直接登录');
    let userId: string;
    let claimed = false;
    if (auth.token && getUser(auth.userId)?.anonymous && listIdentities(auth.userId).length === 0) {
      addIdentity(auth.userId, 'email', email, { password, verified: true });
      userId = auth.userId;
      revokeAllSessions(userId);
      claimed = true;
    } else {
      const user = createUser();
      addIdentity(user.id, 'email', email, { password, verified: true });
      acceptPrivacy(user.id, PRIVACY_VERSION);
      userId = user.id;
    }
    makeRegistered(userId);
    const s = createSession(userId, { client: auth.client, ip: auth.ip });
    return { token: s.token, expiresAt: s.expiresAt, userId, created: true, claimed };
  });
});

/** 邮箱验证码一键登录（未注册则自动建号，访客首次登录自动保留试用数据） */
route('POST', '/api/auth/email/login', ({ body, auth }) => {
  const email = emailOf(body.email);
  rateLimit('login:' + auth.ip, 60, 3600_000);
  if (!verifyCode(email, 'login', String(body.code || ''))) throw new HttpError(400, '验证码不对或已过期');
  return tx(sql(), () => {
    let userId: string;
    let created = false;
    let claimed = false;
    const existing = findUserByIdentity('email', email);
    if (existing) {
      userId = existing.id;
    } else if (auth.token && getUser(auth.userId)?.anonymous && listIdentities(auth.userId).length === 0) {
      addIdentity(auth.userId, 'email', email, { verified: true });
      userId = auth.userId;
      revokeAllSessions(userId);
      claimed = true;
    } else {
      const r = findOrCreateByIdentity('email', email);
      userId = r.user.id;
      created = r.created;
      acceptPrivacy(userId, PRIVACY_VERSION);
    }
    makeRegistered(userId);
    const s = createSession(userId, { client: auth.client, ip: auth.ip });
    return { token: s.token, expiresAt: s.expiresAt, userId, created, claimed };
  });
});

/** Sign in with Apple：验签 Apple identityToken，已注册则登录，新用户自动升级当前访客或建号 */
route('POST', '/api/auth/apple', async ({ body, auth }) => {
  rateLimit('apple-login:' + auth.ip, 30, 3600_000);
  const identityToken = typeof body.identityToken === 'string' ? body.identityToken.trim() : '';
  if (!identityToken) throw new HttpError(400, 'Apple 登录凭据无效');
  const claims = await verifyAppleIdentityToken(identityToken);
  const fullName = typeof body.fullName === 'string' ? body.fullName.trim().slice(0, 60) : '';
  return tx(sql(), () => {
    let userId: string;
    let created = false;
    let claimed = false;
    const existing = findUserByIdentity('apple', claims.sub);
    if (existing) {
      userId = existing.id;
    } else if (auth.token && getUser(auth.userId)?.anonymous && listIdentities(auth.userId).length === 0) {
      addIdentity(auth.userId, 'apple', claims.sub, { verified: true, meta: { email: claims.email, fullName: fullName || undefined } });
      userId = auth.userId;
      revokeAllSessions(userId);
      claimed = true;
    } else {
      const r = findOrCreateByIdentity('apple', claims.sub, { email: claims.email, fullName: fullName || undefined });
      userId = r.user.id;
      created = r.created;
      acceptPrivacy(userId, PRIVACY_VERSION);
    }
    // Apple 首次授权若带回了已验证邮箱且该邮箱未被占用，顺便自动关联
    if (claims.email && claims.emailVerified && !findUserByIdentity('email', claims.email)) {
      addIdentity(userId, 'email', claims.email, { verified: true });
    }
    makeRegistered(userId);
    if (fullName) {
      withUser(userId, () => {
        if (!db().profile.name) {
          db().profile.name = fullName;
          save();
        }
      });
    }
    const s = createSession(userId, { client: auth.client, ip: auth.ip });
    return { token: s.token, expiresAt: s.expiresAt, userId, created, claimed };
  });
});

/** 通过邮箱或手机验证码重置密码 */
route('POST', '/api/auth/password/reset', ({ body, auth }) => {
  const rawTarget = String(body.target || '').trim();
  const isEmail = rawTarget.includes('@');
  const target = isEmail ? emailOf(rawTarget) : phoneOf(rawTarget);
  const password = validPasswordOf(body.password);
  rateLimit('pw-reset-ip:' + auth.ip, 20, 3600_000);
  rateLimit('pw-reset-target:' + target, 8, 3600_000);
  if (!verifyCode(target, 'reset_password', String(body.code || ''))) {
    throw new HttpError(400, '验证码不对或已过期');
  }
  if (!resetPasswordByIdentity(isEmail ? 'email' : 'phone', target, password)) {
    throw new HttpError(404, '当前账号未绑定该邮箱或手机号');
  }
  return { ok: true };
});

/** 已登录账号绑定邮箱 */
route('POST', '/api/account/bind/email', ({ body, auth }) => {
  const u = auth.token ? getUser(auth.userId) : null;
  if (!u || u.anonymous) throw new HttpError(403, '请先登录正式账号再绑定');
  const email = emailOf(body.email);
  rateLimit('bind:' + auth.userId, 15, 3600_000);
  if (!verifyCode(email, 'bind', String(body.code || ''))) throw new HttpError(400, '验证码不对或已过期');
  const password = typeof body.password === 'string' && body.password.trim() ? validPasswordOf(body.password) : undefined;
  addIdentity(u.id, 'email', email, { password: hasPassword(u.id) ? undefined : password, verified: true });
  return { ok: true };
});

/** 已登录账号绑定手机号 */
route('POST', '/api/account/bind/phone', ({ body, auth }) => {
  const u = auth.token ? getUser(auth.userId) : null;
  if (!u || u.anonymous) throw new HttpError(403, '请先登录正式账号再绑定');
  const phone = phoneOf(body.phone);
  rateLimit('bind:' + auth.userId, 15, 3600_000);
  if (!verifyCode(phone, 'bind', String(body.code || ''))) throw new HttpError(400, '验证码不对或已过期');
  const password = typeof body.password === 'string' && body.password.trim() ? validPasswordOf(body.password) : undefined;
  addIdentity(u.id, 'phone', phone, { password: hasPassword(u.id) ? undefined : password, verified: true });
  return { ok: true };
});

// 仅升级已接受协议的当前访客，注册后设备标识和旧会话不再能访问账户。
route('POST', '/api/auth/password/register', ({ body, auth }) => {
  rateLimit('pw-register:' + auth.ip, 15, 3600_000);
  const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!/^[a-z][a-z0-9_]{3,23}$/.test(username)) throw new HttpError(400, '账号需以字母开头，使用 4–24 位英文字母、数字或下划线');
  if (password.trim().length < 8 || password.length > 128) throw new HttpError(400, '密码需为 8–128 位，首尾空格不计入最低长度');
  return tx(sql(), () => {
    const user = getUser(auth.userId);
    if (!auth.token || !user?.anonymous || user.role !== 'user' || !user.privacyAcceptedAt || listIdentities(user.id).length) {
      throw new HttpError(403, '请先以访客身份同意用户协议和隐私政策');
    }
    if (['admin', 'root', process.env.ADMIN_USERNAME?.trim().toLowerCase()].includes(username) || findUserByIdentity('password', username)) {
      throw new HttpError(409, '该账号不可用，请换一个');
    }
    addIdentity(user.id, 'password', username, { password, verified: true });
    makeRegistered(user.id);
    revokeAllSessions(user.id);
    const s = createSession(user.id, { client: auth.client, ip: auth.ip });
    return { token: s.token, expiresAt: s.expiresAt, userId: user.id, created: true, claimed: true };
  });
});

route('POST', '/api/auth/password/login', ({ body, auth }) => {
  const identifier = String(body.identifier ?? body.username ?? '').trim();
  const password = String(body.password || '');
  if (!identifier || !password) throw new HttpError(400, '请输入账号和密码');
  rateLimit('pw-login:' + auth.ip, 30, 3600_000);
  rateLimit('pw-login-u:' + identifier.toLowerCase(), 20, 3600_000);
  const user = loginWithPassword(identifier, password);
  if (!user) throw new HttpError(401, '账号或密码不正确');
  const s = createSession(user.id, { client: auth.client, ip: auth.ip });
  return { token: s.token, expiresAt: s.expiresAt, userId: user.id, created: false, claimed: false };
});

route('POST', '/api/auth/password/recovery-code', ({body,auth})=>{
  if (!auth.token || getUser(auth.userId)?.role !== 'user') throw new HttpError(403,'仅支持个人密码账号');
  rateLimit('recovery-code:'+auth.userId,8,3600_000);
  const code = issueRecoveryCode(auth.userId,String(body.password || ''));
  if (!code) throw new HttpError(400,'请核对当前密码');
  return {code};
});

route('POST','/api/auth/password/recover',({body,auth})=>{
  const username = str(body.username,64).trim().toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  rateLimit('recover-ip:'+auth.ip,20,3600_000);
  rateLimit('recover-account:'+username,8,3600_000);
  if (password.trim().length < 8 || password.length > 128) throw new HttpError(400,'新密码需为 8–128 位');
  if (!recoverAccount(username,str(body.code,100).trim(),password)) throw new HttpError(400,'账号或恢复码无效');
  return {ok:true};
});

route('POST', '/api/auth/password/change', ({ body, auth }) => {
  if (!auth.token) throw new HttpError(401, '请先登录');
  rateLimit('pw-change:' + auth.userId, 10, 3600_000);
  const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
  if (!currentPassword) throw new HttpError(400, '请输入当前密码');
  if (newPassword.trim().length < 8 || newPassword.length > 128) {
    throw new HttpError(400, '新密码需为 8–128 位，首尾空格不计入最低长度');
  }
  if (currentPassword === newPassword) throw new HttpError(400, '新密码不能与当前密码相同');
  return tx(sql(), () => {
    if (!changePassword(auth.userId, currentPassword, newPassword)) {
      throw new HttpError(401, '当前密码不正确或该账号未设置密码');
    }
    revokeAllSessions(auth.userId);
    const s = createSession(auth.userId, { client: auth.client, ip: auth.ip });
    return { ok: true, token: s.token, expiresAt: s.expiresAt };
  });
});

route('POST', '/api/auth/logout', ({ auth }) => {
  if (auth.token) revokeSession(auth.token);
  return { ok: true };
});

/** 注销账户：删除账户和全部数据，只能由已登录的账户自己发起 */
route('DELETE', '/api/account', ({ auth }) => {
  if (!auth.token) throw new HttpError(401, '请先登录');
  deleteUser(auth.userId);
  return { ok: true };
});

// ---------- 官网：我的记录（只读汇总，不含原始对话、财务和记忆） ----------

route('GET', '/api/public/records', ({ auth }) => {
  // 只给带了登录 token 的请求看，网页上直接打开不会看到任何人的数据
  if (!auth.token) return { loggedIn: false };
  const s = db();
  const at = today();
  const ws = weekStart(at);
  const we = addDays(ws, 6);
  const active = s.goals.filter((g) => g.status === 'active');
  const tasks = active.flatMap((g) => g.tasks.filter((t) => !t.rescheduled));
  const week = tasks.filter((t) => t.due >= ws && t.due <= we);
  const days = Array.from({ length: 14 }, (_, i) => {
    const date = addDays(at, i - 13);
    return {
      date,
      tasks: s.goals.flatMap((g) => g.tasks).filter((t) => t.status === 'done' && (t.doneAt || t.due).slice(0, 10) === date).length,
      habits: s.habits.filter((h) => h.logs.some((l) => l.date === date && l.done)).length,
    };
  });
  const dates = new Set(s.journals.map((j) => j.date));
  let streak = 0;
  // 今天还没复盘不算断
  for (let d = dates.has(at) ? at : addDays(at, -1); dates.has(d); d = addDays(d, -1)) streak++;
  const dayProgress = (date: string) => {
    const ts = tasks.filter((t) => t.due === date);
    const hs = s.habits.map((h) => h.logs.find((l) => l.date === date)).filter(Boolean) as { done: boolean }[];
    return [ts.length ? `任务 ${ts.filter((t) => t.status === 'done').length}/${ts.length}` : '', hs.length ? `习惯 ${hs.filter((l) => l.done).length}/${hs.length}` : ''].filter(Boolean).join(' · ');
  };
  return {
    loggedIn: Boolean(auth.token),
    name: s.profile.name,
    today: at,
    summary: {
      weekDone: week.filter((t) => t.status === 'done').length,
      weekTotal: week.length,
      streak,
      journals14: s.journals.filter((j) => diffDays(at, j.date) < 14).length,
      habitDone14: days.reduce((n, d) => n + d.habits, 0),
    },
    goals: active.map((g) => {
      const p = goalProgress(g, at);
      return { title: g.title, deadline: g.deadline, fixed: g.deadlineType === 'fixed', daysLeft: Math.max(0, diffDays(g.deadline, at)), done: p.done, total: p.total, rate: Math.round(p.rate * 100), expected: Math.round(p.expected * 100) };
    }),
    days,
    journals: s.journals.slice(0, 10).map((j) => ({ date: j.date, mood: j.mood, stress: j.stress, summary: j.summary, bedtime: j.sleep?.bedtime || '', progress: dayProgress(j.date) })),
  };
});

// ---------- 目标 ----------

route('GET', '/api/goals/suggestions', ({ query }) => {
  // 首次规划优先保证生成计划，不让自动加载的推荐占用唯一的并发请求或最后一次额度。
  if (query.get('reservePlan') === '1' && (!db().goals.length || aiStatus(currentUserId()).aiRemaining === 1)) {
    return ruleSuggestions();
  }
  return suggestGoals();
});

route('POST', '/api/goals/preview', async ({ body }) => {
  const title = str(body.title, 200).trim();
  if (!title) throw new HttpError(400, '请填写目标');
  if (!isDate(body.deadline) || body.deadline <= today()) throw new HttpError(400, '请选择一个未来的截止日期');
  const deadlineType = body.deadlineType === 'fixed' || body.deadlineType === 'flexible' ? body.deadlineType : undefined;
  return planGoal({ title, why: str(body.why, 500), deadline: body.deadline, deadlineType, weeklyHours: Number(body.weeklyHours) || undefined }, db().profile);
});

route('POST', '/api/goals/confirm', ({ body }) => {
  const title = str(body.title, 200).trim();
  if (!title) throw new HttpError(400, '请填写目标');
  if (!isDate(body.deadline) || body.deadline <= today()) throw new HttpError(400, '请选择一个未来的截止日期');
  const previewId = str(body.id, 100);
  const existing = previewId && db().goals.find(g => g.previewId === previewId);
  if (existing) return existing;
  const goalId = uid('g_');
  const deadlineType = body.deadlineType === 'fixed' ? 'fixed' : 'flexible';
  const weeklyHours = Math.max(1, Math.min(40, Number(body.weeklyHours) || db().profile.weeklyHours || 6));
  const rawMilestones = Array.isArray(body.milestones) ? body.milestones : [];
  const milestoneMap = new Map<string, string>();
  const milestones = rawMilestones.slice(0, 8).map((m: Record<string, unknown>) => {
    const nextId = uid('m_');
    if (typeof m?.id === 'string') milestoneMap.set(m.id, nextId);
    const start = isDate(m?.start) ? m.start : today();
    const end = isDate(m?.end) && m.end >= start ? (m.end > body.deadline ? body.deadline : m.end) : body.deadline;
    return {
      id: nextId,
      title: str(m?.title, 80) || '阶段',
      level: 'phase' as const,
      start,
      end,
      ...(Array.isArray(m?.weekly) ? { weekly: m.weekly } : {}),
      ...(Array.isArray(m?.oneOff) ? { oneOff: m.oneOff } : {}),
    };
  });
  if (!milestones.length) {
    milestones.push({ id: uid('m_'), title: '推进阶段', level: 'phase', start: today(), end: body.deadline });
  }
  const rawTasks = Array.isArray(body.tasks) ? body.tasks : [];
  const tasks = rawTasks
    .filter((t: Record<string, unknown>) => t && str(t.title, 200).trim())
    .slice(0, 160)
    .map((t: Record<string, unknown>) => {
      let due = isDate(t.due) ? t.due : today();
      if (deadlineType === 'fixed' && due > body.deadline) due = body.deadline;
      const mapped = typeof t.milestoneId === 'string' ? milestoneMap.get(t.milestoneId) : undefined;
      const fallbackMs = milestones.find((m) => due >= m.start && due <= m.end) || milestones[milestones.length - 1];
      return {
        id: uid('t_'),
        goalId,
        milestoneId: mapped || fallbackMs.id,
        title: str(t.title, 200).trim(),
        due,
        estimateHours: Math.max(0.25, Math.min(8, Number(t.estimateHours) || 1)),
        status: 'todo' as const,
      };
    })
    .sort((a, b) => a.due.localeCompare(b.due));
  if (!tasks.length) throw new HttpError(400, "请至少保留一项任务，或重新生成计划");
  const f = (body.feasibility && typeof body.feasibility === 'object' ? body.feasibility : {}) as Record<string, unknown>;
  const goal = {
    id: goalId,
    previewId,
    title,
    why: str(body.why, 500),
    horizon: (['short', 'mid', 'long'].includes(String(body.horizon)) ? body.horizon : 'mid') as 'short' | 'mid' | 'long',
    deadline: body.deadline,
    deadlineType: deadlineType as 'fixed' | 'flexible',
    status: 'active' as const,
    weeklyHours,
    createdAt: today(),
    feasibility: {
      score: Math.max(0, Math.min(100, Math.round(Number(f.score) || 70))),
      verdict: str(f.verdict, 120) || '可以开始，按实际进度再调整',
      strengths: Array.isArray(f.strengths) ? f.strengths.map((x) => str(x, 200)).filter(Boolean).slice(0, 6) : [],
      gaps: Array.isArray(f.gaps) ? f.gaps.map((x) => str(x, 200)).filter(Boolean).slice(0, 6) : [],
      risks: Array.isArray(f.risks) ? f.risks.map((x) => str(x, 200)).filter(Boolean).slice(0, 6) : [],
    },
    keywords: Array.isArray(body.keywords) ? body.keywords.map((x: unknown) => str(x, 30)).filter(Boolean).slice(0, 12) : [],
    generationSource: (body.generationSource === 'ai' ? 'ai' : 'rules') as 'ai' | 'rules',
    milestones,
    tasks,
    adjustments: [],
  };
  db().goals.unshift(goal);
  scan();
  save();
  return goal;
});

route('POST', '/api/goals', async ({ body }) => {
  const title = str(body.title, 200).trim();
  if (!title) throw new HttpError(400, '请填写目标');
  if (!isDate(body.deadline) || body.deadline <= today()) throw new HttpError(400, '请选择一个未来的截止日期');
  const deadlineType = body.deadlineType === 'fixed' || body.deadlineType === 'flexible' ? body.deadlineType : undefined;
  const goal = await planGoal({ title, why: str(body.why, 500), deadline: body.deadline, deadlineType, weeklyHours: Number(body.weeklyHours) || undefined }, db().profile);
  db().goals.unshift(goal);
  scan();
  save();
  return goal;
});

route('DELETE', '/api/goals/:id', ({ params }) => {
  const s = db();
  goalOf(params.id);
  sql().prepare("DELETE FROM plan_changes WHERE space_id=? AND EXISTS (SELECT 1 FROM json_each(payload,'$.before') WHERE json_extract(value,'$.id')=?)").run(spaceId(),params.id);
  s.goals = s.goals.filter((g) => g.id !== params.id);
  s.reports = s.reports.filter((r) => r.goalId !== params.id);
  // 删除目标时清掉提醒中的内容，保留当天已用的提醒名额。
  for (const i of s.insights) if (i.action?.targetId===params.id)
    Object.assign(i,{status:'expired',key:'removed:'+i.id,action:undefined,title:'',body:'',evidence:[]});
  scan();
  save();
  return { ok: true };
});

function editGoal(original: ReturnType<typeof goalOf>, body: Record<string, any>) {
  const g = structuredClone(original);
  if (['active', 'paused', 'done'].includes(body.status)) g.status = body.status;
  if (body.deadlineType === 'fixed' || body.deadlineType === 'flexible') g.deadlineType = body.deadlineType;
  if (typeof body.title === 'string' && body.title.trim()) g.title = str(body.title, 200).trim();
  if (typeof body.why === 'string') g.why = str(body.why, 500).trim();
  if (isDate(body.deadline)) {
    if (body.deadline <= today() && body.deadline !== g.deadline) throw new HttpError(400, '请选择一个未来的截止日期');
    g.deadline = body.deadline;
  }
  if (body.weeklyHours !== undefined) {
    const h = Number(body.weeklyHours);
    if (!Number.isFinite(h) || h < 1 || h > 40) throw new HttpError(400, '每周投入需在 1–40 小时之间');
    g.weeklyHours = h;
  }
  return g;
}

function validateSchedule(g: ReturnType<typeof goalOf>) {
  const beyond = g.tasks.filter(t => !t.rescheduled && t.status === 'todo' && t.due > g.deadline);
  if (beyond.length && g.deadlineType === 'fixed')
    throw new HttpError(409, '还有 ' + beyond.length + ' 项任务超过截止日，请先改期或选择重新生成预览');
}

route('PATCH', '/api/goals/:id', ({params,body}) => {
  const original = goalOf(params.id);
  const g = editGoal(original,body);
  validateSchedule(g);
  Object.assign(original,g);
  scan();
  save();
  return g;
});

async function regenerate(g: ReturnType<typeof goalOf>) {
  if (g.deadline <= today()) throw new HttpError(400, '请先调整截止日期');
  const next = await planGoal({title:g.title, why:g.why, deadline:g.deadline, deadlineType:g.deadlineType, weeklyHours:g.weeklyHours}, db().profile);
  if (!next.tasks.length) throw new HttpError(409, '没有可执行任务，请调整时间');
  const keep = g.tasks.filter(t => t.status !== 'todo' || t.manual || t.rescheduled);
  for (const t of [...keep,...next.tasks]) {
    t.goalId = g.id;
    t.milestoneId = next.milestones.find(m => t.due >= m.start && t.due <= m.end)?.id || next.milestones[0]?.id || '';
  }
  Object.assign(g, {feasibility:next.feasibility, keywords:next.keywords, generationSource:next.generationSource,
    milestones:next.milestones, plannedThrough:next.plannedThrough,
    tasks:[...keep,...next.tasks].sort((a,b)=>a.due.localeCompare(b.due))});
}

route('POST', '/api/goals/:id/edit-preview', async ({params,body}) => {
  const before = structuredClone(goalOf(params.id));
  const after = editGoal(before,body);
  if (body.regenerate) await regenerate(after);
  validateSchedule(after);
  const preview = stage({before:[before],after:[after]}, 'manual');
  if (!preview) throw new HttpError(400,'计划没有变化');
  return preview;
});

route('POST','/api/goals/:id/results',({params,body})=>{
  const g = goalOf(params.id);
  const value = str(body.value,200).trim();
  if (body.baseline !== undefined) g.baseline = str(body.baseline,100).trim();
  if (body.targetResult !== undefined) g.targetResult = str(body.targetResult,100).trim();
  if (value && (g.results?.[0]?.value !== value || g.results[0].date !== today())) {
    g.results = [{date:today(),value},...(g.results ?? [])];
  }
  save();
  return g;
});

route('GET','/api/goals/:id/history',({params})=>{
  goalOf(params.id);
  const rows = sql().prepare('SELECT payload FROM plan_changes WHERE space_id=? AND applied IS NOT NULL ORDER BY rowid DESC LIMIT 10').all(spaceId());
  return rows.flatMap(row=>{
    const {before,after} = JSON.parse(String(row.payload));
    const i = before.findIndex((g:{id:string})=>g.id===params.id);
    return i < 0 ? [] : [describe(before[i],after[i])];
  });
});

route('POST','/api/goals/:id/undo-preview',({params})=>{
  const change = lastChange(params.id);
  const preview = change && stage(change,'manual');
  if (!preview) throw new HttpError(409,'暂无可撤销的调整');
  return preview;
});

route('POST', '/api/goals/:id/regenerate', async ({ params }) => {
  const before = structuredClone(goalOf(params.id));
  const g = structuredClone(before);
  await regenerate(g);
  validateSchedule(g);
  const preview = stage({before:[before],after:[g]},today());
  if (preview) decide(preview.previewId,true);
  scan();
  save();
  return g;
});

route('PATCH', '/api/goals/:id/tasks/:tid', ({ params, body }) => {
  const g = goalOf(params.id);
  const t = g.tasks.find((x) => x.id === params.tid);
  if (!t) throw notFound('任务');
  if (body.date !== undefined && (!isDate(body.date) || body.date > today())) throw new HttpError(400, '完成日期无效');
  if (body.date && t.status === 'done' && t.doneAt && t.doneAt !== body.date)
    throw new HttpError(409, '任务已在其他日期完成，请先核对原记录');
  if (['todo', 'done', 'skipped'].includes(body.status)) {
    t.status = body.status;
    t.doneAt = body.status === 'done' ? body.date ?? today() : undefined;
    if (body.status !== 'done') t.evidence = undefined;
  }
  if (body.title !== undefined) t.title = str(body.title, 200) || t.title;
  if (body.estimateHours !== undefined) {
    const h = Number(body.estimateHours);
    if (Number.isFinite(h) && h >= 0.25 && h <= 8) t.estimateHours = h;
  }
  if (isDate(body.due)) {
    if (g.deadlineType === 'fixed' && body.due > g.deadline) {
      throw new HttpError(400, `固定截止日目标的任务不能排在截止日（${g.deadline}）之后`);
    }
    t.due = body.due;
    const m = g.milestones.find((x) => t.due >= x.start && t.due <= x.end) || g.milestones[g.milestones.length - 1];
    if (m) t.milestoneId = m.id;
  }
  g.tasks.sort((a, b) => a.due.localeCompare(b.due));
  scan();
  save();
  return g;
});

route('DELETE', '/api/goals/:id/tasks/:tid', ({ params }) => {
  const g = goalOf(params.id);
  const before = g.tasks.length;
  g.tasks = g.tasks.filter((x) => x.id !== params.tid);
  if (g.tasks.length === before) throw notFound('任务');
  scan();
  save();
  return g;
});

route('POST', '/api/goals/:id/tasks', ({ params, body }) => {
  const g = goalOf(params.id);
  const title = str(body.title, 200).trim();
  if (!title) throw new HttpError(400, '请填写任务');
  const due = isDate(body.due) ? body.due : today();
  if (g.deadlineType === 'fixed' && due > g.deadline) {
    throw new HttpError(400, `固定截止日目标的任务不能排在截止日（${g.deadline}）之后`);
  }
  const m = g.milestones.find((x) => due >= x.start && due <= x.end) || g.milestones[g.milestones.length - 1];
  g.tasks.push({ manual:true, id: uid('t_'), goalId: g.id, milestoneId: m?.id || '', title, due, estimateHours: Number(body.estimateHours) || 1, status: 'todo' });
  g.tasks.sort((a, b) => a.due.localeCompare(b.due));
  scan();
  save();
  return g;
});

route('POST', '/api/goals/:id/diagnose', async ({ params }) => {
  const adj = await diagnose(params.id);
  save();
  return adj;
});

route('POST', '/api/goals/:id/adjustments/:aid', ({ params, body }) => {
  if (typeof body.accept !== 'boolean') throw new HttpError(400, '请确认或取消调整');
  const g = resolveAdjustment(params.id, params.aid, body.accept);
  scan();
  save();
  return g;
});

route('POST', '/api/goals/:id/report', async ({ params }) => {
  goalOf(params.id);
  const r = await makeReport(params.id);
  for (const i of db().insights) if (i.action?.type === 'report' && i.action.targetId === params.id) i.status = 'done';
  save();
  return r;
});

// ---------- 生活记录 ----------

// 找出日记之后新增的消息。旧版保存后会从新开场白继续聊，新版则会带上原对话。
function unsavedMessages(saved: ChatMessage[], draft: ChatMessage[]): ChatMessage[] {
  if (!saved.length || !draft.length) return draft;
  const same = (a: ChatMessage, b: ChatMessage) => a.role === b.role && a.content === b.content;
  if (draft.length <= saved.length && draft.every((m, i) => same(m, saved[i]))) return [];
  // 满窗口的第一条可能是正常回复，不能当作开场白去掉。
  const start = draft.length < REVIEW_HISTORY_LIMIT && draft[0].role === 'assistant' ? 1 : 0;
  const tail = draft.slice(start);
  for (let n = Math.min(saved.length, tail.length); n > 0; n--) {
    if (tail.slice(0, n).every((m, i) => same(m, saved[saved.length - n + i]))) return tail.slice(n);
  }
  return tail;
}

route('GET', '/api/review/opening', ({ query }) => {
  const d = isDate(query.get('date')) ? query.get('date')! : today();
  const goalId = query.get('goalId');
  if (goalId) {
    goalOf(goalId);
    return {...reviewOpening(d), messages:getChatDraft(d+'#'+goalId) ?? []};
  }
  const saved = db().journals.find(j => j.date === d)?.messages ?? [];
  const messages = [...saved, ...unsavedMessages(saved, getChatDraft(d) ?? [])].slice(-REVIEW_HISTORY_LIMIT);
  return { ...reviewOpening(d), ...(messages.length ? { messages } : {}) };
});

route('GET', '/api/patterns', () => findPatterns());

route('POST', '/api/review/lighten', ({ body }) => {
  const r = lightenTomorrow(Array.isArray(body.taskIds) ? body.taskIds.map((x: unknown) => str(x, 40)) : []);
  scan();
  save();
  return r;
});

route('POST', '/api/patterns/:id/apply', ({ params }) => {
  const r = applyPattern(params.id);
  scan();
  save();
  return r;
});

route('GET', '/api/goals/:id/factors', ({ params }) => goalFactors(params.id));

route('POST', '/api/goals/:id/tasks/:tid/split', ({ params, body }) => {
  const g = goalOf(params.id);
  const t = g.tasks.find(x => x.id === params.tid);
  if (!t || t.status !== 'todo' || t.rescheduled || t.estimateHours < 0.5 || t.estimateHours !== body.hours)
    throw new HttpError(409, '任务已变化，请刷新后重试');
  if (g.deadlineType === 'fixed' && g.deadline < today()) throw new HttpError(409, '已过截止日期');
  const m = g.milestones.find(x => x.start <= today() && x.end >= today());
  t.estimateHours -= 0.25;
  g.tasks.unshift({id:uid('t_'), goalId:g.id, milestoneId:m?.id ?? t.milestoneId,
    title:'先做 15 分钟 · '+t.title, due:today(), estimateHours:0.25, status:'todo', manual:true});
  scan();
  save();
  return g;
});

route('POST', '/api/goals/:id/tasks/:tid/reason', ({ params, body }) => {
  const t = setTaskReason(params.id, params.tid, body.reason);
  scan();
  save();
  return t;
});

route('POST', '/api/plan/decision', ({body}) => {
  if (typeof body.previewId !== 'string' || typeof body.accept !== 'boolean') throw new HttpError(400,'请确认或取消调整');
  return tx(sql(),()=>{
    const {day,reply} = decide(body.previewId,body.accept);
    if (body.accept) scan();
    const messages = getChatDraft(day);
    if (messages) saveChatDraft(day,[...messages,{role:'assistant',content:reply}]);
    return {reply};
  });
});

route('POST', '/api/journal/reply', async ({ body,emit }) => {
  if (body.goalId !== undefined && (typeof body.goalId !== 'string' || goalOf(body.goalId).status !== 'active'))
    throw new HttpError(409,'目标已不可调整');
  const s = db();
  const date = isDate(body.date) ? body.date : today();
  const incoming = messagesOf(body.messages, REVIEW_HISTORY_LIMIT);
  // 聊天里可能新建了目标/习惯，或者直接打了卡：有变化时告诉客户端刷新
  const snapshot = () => JSON.stringify([s.memory.length,s.goals.map((g) => [g.id, g.title, g.why, g.deadline, g.weeklyHours, g.tasks.map((t) => [t.status, t.reason, t.due, t.title, t.rescheduled, t.estimateHours])]), s.habits.map((h) => [h.id, h.title, h.cue, h.target, h.logs.length, h.logs.at(-1)])]);
  if (incoming.at(-1)?.role !== 'user' || !incoming.at(-1)?.content.trim()) throw new HttpError(400, '请输入消息');
  const draftKey = body.goalId ? date+'#'+body.goalId : date;
  saveChatDraft(draftKey, incoming);
  const ai = aiStatus(currentUserId());
  const localMemory=!body.goalId && memoryCommand(incoming.at(-1)!.content);
  if (!localMemory && !ai.aiAvailable) throw new HttpError(503, '云端 AI 暂未配置');
  if (!localMemory && !ai.aiConsent) throw new HttpError(403, '请在账号设置中开启云端 AI');
  if (!localMemory && !ai.enabled) throw new HttpError(429, '云端 AI 额度已用完');
  const snap = snapshot();
  let previewId: string | undefined;
  let reply: string;
  try {
    reply = await companionReply(incoming.slice(-40), date, body.goalId, id=>{previewId=id},emit);
  } catch (error) {
    console.warn('[review] 生成回复失败', error instanceof Error ? error.name : 'Error');
    if ((error as {status?:number}).status === 409) throw error;
    if (snapshot() !== snap) return { error: '部分操作已保存，AI 暂未能生成回复。', created: '1' };
    throw new HttpError(503, '云端 AI 暂时无法回复');
  }
  saveChatDraft(draftKey, [...incoming, { role: 'assistant', content: reply }]);
  const nextSnap = snapshot();
  if (snap!==nextSnap) scan();
  return { reply, previewId, ...(snap !== nextSnap ? { created: '1' } : {}) };
});

route('DELETE', '/api/journal/draft', ({ query }) => {
  const d = isDate(query.get('date')) ? query.get('date')! : today();
  const goalId = query.get('goalId');
  clearChatDraft(goalId ? d+'#'+goalId : d);
  return { ok: true, date: d };
});

route('PATCH', '/api/journal/:id', ({ params, body }) => {
  const s = db();
  const j = s.journals.find((x) => x.id === params.id);
  if (!j) throw notFound('日记');
  if (typeof body.summary === 'string') j.summary = str(body.summary, 1000);
  if (body.mood !== undefined) {
    const m = Math.min(5, Math.max(1, Number(body.mood) || j.mood));
    j.mood = m;
    const labels = ['', '很低落', '有点低落', '平静', '不错', '很好'];
    j.moodLabel = labels[m] || j.moodLabel;
  }
  if (Array.isArray(body.events)) {
    j.events = body.events.map((x: unknown) => str(x, 300)).filter(Boolean).slice(0, 10);
  }
  save();
  return j;
});

route('POST', '/api/journal/extract', async ({ body }) => {
  const messages = messagesOf(body.messages, REVIEW_HISTORY_LIMIT);
  if (!messages.some((m) => m.role === 'user')) throw new HttpError(400, '还没有聊天内容');
  return extractJournal(messages, isDate(body.date) ? body.date : today(), body.rulesOnly === true);
});

route('POST', '/api/journal', ({ body }) => {
  const s = db();
  const e = body as JournalEntry;
  if (!isDate(e.date)) throw new HttpError(400, '日期无效');
  const previous = s.journals.find(j => j.date === e.date);
  const entry: JournalEntry = {
    id: previous?.id ?? newJournalId(),
    date: e.date,
    messages: messagesOf(e.messages, REVIEW_HISTORY_LIMIT),
    summary: str(e.summary, 1000),
    events: (e.events || []).map((x) => str(x, 300)).slice(0, 10),
    mood: Math.min(5, Math.max(1, Number(e.mood) || 3)),
    moodLabel: str(e.moodLabel, 20),
    stress: Math.min(5, Math.max(1, Number(e.stress) || 2)),
    stressSources: (e.stressSources || []).map((x) => str(x, 20)),
    sleep: e.sleep,
    taskUpdates: Array.isArray(e.taskUpdates) ? e.taskUpdates : [],
    habitUpdates: Array.isArray(e.habitUpdates) ? e.habitUpdates.filter((u) => u && typeof u.habitId === 'string').map((u) => ({ habitId: u.habitId, done: Boolean(u.done), value: str(u.value, 20) || undefined, note: str(u.note, 120) })) : [],
    memoryCandidates: [],
    tags: (e.tags || []).map((x) => str(x, 20)).slice(0, 8),
  };
  // Only apply fresh evidence. Replaying old updates could undo later manual edits.
  if (previous && entry.messages.length) {
    const delta = unsavedMessages(previous.messages, entry.messages);
    if (!delta.length) return { entry: previous, insights: [], wrapUp: reviewWrapUp(e.date) };
    entry.messages = [...previous.messages, ...delta];
    entry.summary = [...new Set([previous.summary, entry.summary].filter(Boolean))].join('\n');
    entry.events = [...new Set([...previous.events, ...entry.events])];
    entry.tags = [...new Set([...previous.tags, ...entry.tags])];
    entry.sleep ??= previous.sleep;
  } else if (previous) {
    throw new HttpError(409, '请通过编辑日记修改已保存的复盘');
  }
  // 用户勾选保留的记忆
  for (const content of (Array.isArray(body.keepMemories) ? body.keepMemories : []).map((x: unknown) => str(x, 300)).filter(Boolean)) {
    if (duplicate(s,content)) continue;
    s.memory.push({ id: uid('mem_'), category: 'pattern', content, source: 'journal', sourceId: entry.id, createdAt: now(), aiUsable: true });
  }
  s.journals = s.journals.filter((j) => j.date !== entry.date);
  s.journals.unshift(entry);
  s.journals.sort((a, b) => b.date.localeCompare(a.date));
  applyJournal(entry);
  if (previous) {
    entry.taskUpdates = [...previous.taskUpdates.filter(old => !entry.taskUpdates.some(u => u.taskId === old.taskId)), ...entry.taskUpdates];
    entry.habitUpdates = [...(previous.habitUpdates || []).filter(old => !entry.habitUpdates?.some(u => u.habitId === old.habitId)), ...(entry.habitUpdates || [])];
  }
  // 只有已归档的草稿才可移除，保留整理过程中新增的消息。
  const draft = getChatDraft(entry.date);
  const fresh = scan();
  save();
  if (draft && !unsavedMessages(entry.messages, draft).length) clearChatDraft(entry.date);
  return { entry, insights: fresh, wrapUp: reviewWrapUp(entry.date) };
});

route('DELETE', '/api/journal/:id', ({ params }) => {
  const s = db();
  s.journals = s.journals.filter((j) => j.id !== params.id);
  s.memory=s.memory.filter(m=>m.source!=='journal' || m.sourceId!==params.id);
  for (const g of s.goals) for (const t of g.tasks) if (t.evidence === params.id) t.evidence = undefined;
  // 删除复盘时，一并撤回它识别出的习惯打卡
  for (const h of s.habits) h.logs = h.logs.filter((l) => l.journalId !== params.id);
  scan();
  save();
  return { ok: true };
});

// ---------- 记忆 ----------

route('POST', '/api/memory', ({ body }) => {
  const content = str(body.content, 300).trim();
  if (!content) throw new HttpError(400, '内容不能为空');
  const existing=duplicate(db(),content);
  if (existing) return existing;
  const m: MemoryItem = {
    id: uid('mem_'),
    category: ['fact', 'preference', 'pattern', 'concern'].includes(body.category) ? body.category : 'fact',
    content,
    source: 'user',
    createdAt: now(),
    aiUsable: true,
  };
  db().memory.push(m);
  save();
  return m;
});

route('PATCH', '/api/memory/:id', ({ params, body }) => {
  const m = db().memory.find((x) => x.id === params.id);
  if (!m) throw notFound('记忆');
  if (typeof body.aiUsable === 'boolean') m.aiUsable = body.aiUsable;
  if (body.content !== undefined) m.content = str(body.content, 300) || m.content;
  save();
  return m;
});

route('DELETE', '/api/memory/:id', ({ params }) => {
  db().memory = db().memory.filter((m) => m.id !== params.id);
  save();
  return { ok: true };
});

// ---------- 习惯 ----------

route('POST', '/api/habits', ({ body }) => {
  const title = str(body.title, 100).trim();
  if (!title) throw new HttpError(400, '请填写习惯');
  const h: Habit = { weekdays: body.weekdays ? weekdays(body.weekdays) : undefined, id: uid('h_'), title, cue: str(body.cue, 100), target: str(body.target, 100), goalId: body.goalId || undefined, createdAt: today(), logs: [], redesigns: [] };
  db().habits.push(h);
  save();
  return h;
});

route('POST', '/api/habits/:id/log', ({ params, body }) => {
  const h = db().habits.find((x) => x.id === params.id);
  if (!h) throw notFound('习惯');
  const date = isDate(body.date) ? body.date : today();
  h.logs = h.logs.filter((l) => l.date !== date);
  if (body.done !== null) h.logs.push({ date, done: Boolean(body.done), value: str(body.value, 40) || undefined, source: 'manual' });
  h.logs.sort((a, b) => a.date.localeCompare(b.date));
  scan();
  save();
  return h;
});

route('POST', '/api/habits/:id/redesign/apply', ({ params }) => {
  const h = applyRedesign(params.id);
  scan();
  save();
  return h;
});

route('POST', '/api/habits/:id/redesign', async ({ params }) => {
  const h = await redesignHabit(params.id);
  save();
  return h;
});

route('PATCH', '/api/habits/:id', ({ params, body }) => {
  const h = db().habits.find((x) => x.id === params.id);
  if (!h) throw notFound('习惯');
  if (body.title) h.title = str(body.title, 100);
  if (body.cue !== undefined) h.cue = str(body.cue, 100);
  if (body.target !== undefined) h.target = str(body.target, 100);
  scan();
  save();
  return h;
});

route('DELETE', '/api/habits/:id', ({ params }) => {
  db().habits = db().habits.filter((h) => h.id !== params.id);
  scan();
  save();
  return { ok: true };
});

// ---------- 主动提醒 ----------

route('POST', '/api/insights/scan', () => {
  const fresh = catchUp();
  save();
  return { insights: fresh };
});

route('PATCH', '/api/insights/:id', ({ params, body }) => {
  if (!['new', 'dismissed', 'done'].includes(body.status)) throw new HttpError(400, '状态无效');
  const i = setInsightStatus(params.id, body.status);
  save();
  return i;
});

// ---------- 成长教练 ----------

route('POST', '/api/coach/reply', async ({ body }) => ({ reply: await coachReply(str(body.scenarioId, 40), messagesOf(body.messages)) }));

route('POST', '/api/coach/evaluate', async ({ body }) => {
  const messages = messagesOf(body.messages);
  if (!messages.some((m) => m.role === 'user')) throw new HttpError(400, '请先完成至少一轮对话');
  const session = await evaluate(str(body.scenarioId, 40), messages);
  db().coach.unshift(session);
  save();
  return session;
});

// ---------- 人生模拟器 ----------

route('POST', '/api/simulate', async ({ body }) => {
  const input = body as SimInput;
  if (input.kind !== 'career' && input.kind !== 'housing') throw new HttpError(400, '不支持的模拟类型');
  input.years = Math.min(30, Math.max(1, Number(input.years) || 5));
  if (input.kind === 'career' && (!Array.isArray(input.options) || input.options.length < 1 || input.options.length > 4)) throw new HttpError(400, '请提供 1-4 个选项');
  return simulate(input);
});

// ---------- 服务 ----------

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2' };

function serveStatic(pathname: string, res: ServerResponse) {
  let file = join(DIST, decodeURIComponent(pathname));
  if (!file.startsWith(DIST + '/') || !existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
  if (!existsSync(file)) {
    res.writeHead(404).end('请先运行 npm run build');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
}

/** 官网静态页：/ → site/index.html，其他只允许 site/ 目录下的文件 */
function serveSite(pathname: string, res: ServerResponse) {
  const name = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = resolve(SITE_DIR, name);
  if (!file.startsWith(SITE_DIR + '/') || !existsSync(file) || !statSync(file).isFile()) return send(res, 404, { error: 'Not found' });
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=300' });
  if (name === 'index.html' || name === 'records.html') {
    const icp = process.env.ICP_NUMBER || '';
    return res.end(readFileSync(file, 'utf8').replace('ICP 备案号审核中', escapeHTML(icp || 'ICP 备案号审核中')));
  }
  res.end(readFileSync(file));
}

function escapeHTML(s: string) {
  return s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
}

function legalPage(name: string) {
  const file = resolve(LEGAL_DIR, name + '.html');
  const en = name.endsWith('-en');
  return readFileSync(file, 'utf8')
    .replaceAll('{{operator}}', escapeHTML(process.env.OPERATOR_NAME || (en ? '[Operator Name]' : '【待填写运营主体】')))
    .replaceAll('{{contact}}', escapeHTML(process.env.CONTACT_EMAIL || (en ? '[Contact Email]' : '【待填写联系邮箱】')))
    .replaceAll('{{provider}}', escapeHTML(llmInfo.enabled ? provider + ' · ' + llmInfo.model : (en ? 'Cloud AI disabled' : '未启用云端 AI')))
    .replaceAll('{{registration}}', escapeHTML(process.env.AI_REGISTRATION || ''));
}

function send(res: ServerResponse, status: number, data: unknown) {
  const out = data && typeof data === 'object' && !Array.isArray(data) && typeof (data as Record<string, unknown>).error === 'string'
    ? { ...(data as Record<string, unknown>), error: localizeError(String((data as Record<string, unknown>).error)) }
    : data;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(out));
}

sql();
const server = createServer((req, res) => {
  void withLocale(String(req.headers['accept-language'] || ''), String(req.headers['x-timezone'] || ''), async () => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  let url: URL;
  try {
    url = new URL(req.url || '/', 'http://localhost');
    decodeURIComponent(url.pathname);
  } catch {
    return send(res, 400, { error: '地址无效' });
  }
  if (url.pathname === '/health') return send(res, 200, { ok: true });
  // 隐私政策、用户协议：App 里和官网上都用这个地址，支持中英文版
  if (url.pathname === '/legal' || url.pathname === '/legal/') {
    res.writeHead(302, { Location: isEnglish() ? '/legal/privacy-en.html' : '/legal/privacy.html' }).end();
    return;
  }
  if (url.pathname.startsWith('/legal/')) {
    const doc = /^\/legal\/(privacy|terms)(-en)?\.(html|json)$/.exec(url.pathname);
    if (!doc) return send(res, 404, { error: 'Not found' });
    const wantEn = Boolean(doc[2]) || url.searchParams.get('lang') === 'en';
    const html = legalPage(doc[1] + (wantEn ? '-en' : ''));
    if (doc[3] === 'json') {
      // 小程序直接渲染同一份协议正文。
      const paragraphs = Array.from(html.matchAll(/<(h1|h2|p|li)\b[^>]*>(.*?)<\/\1>/gs), m => ({
        tag: m[1], text: m[2].replace(/<[^>]+>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&'),
      }));
      return send(res, 200, { paragraphs });
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(html);
  }
  if (!url.pathname.startsWith('/api/')) {
    if (SERVE_DIST && (url.pathname === '/app' || url.pathname.startsWith('/app/'))) {
      return serveStatic(url.pathname.slice(4) || '/', res);
    }
    return serveSite(url.pathname, res);
  }
  // 微信小程序的 wx.request 不支持 PATCH，用 POST + X-HTTP-Method-Override 代替
  const override = String(req.headers['x-http-method-override'] || '').toUpperCase();
  const method = req.method === 'POST' && override === 'PATCH' ? 'PATCH' : req.method;
  const r = routes.find((x) => x.method === method && x.pattern.test(url.pathname));
  if (!r) return send(res, 404, { error: '接口不存在' });
  const m = url.pathname.match(r.pattern)!;
  const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
  const stream = url.pathname==='/api/journal/reply' && req.headers.accept==='application/x-ndjson';
  const writeEvent=(event:object)=>{
    if (res.destroyed) throw new Error('Disconnected');
    if (!res.headersSent) res.writeHead(200,{'Content-Type':'application/x-ndjson','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'});
    // ASCII 帧允许没有 TextDecoder 的小程序按任意字节分片处理。
    res.write(JSON.stringify(event).replace(/[^\x20-\x7e]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))+'\n');
  };
  try {
    const body = method === 'GET' || method === 'DELETE' ? {} : await readBody(req);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, '请求正文必须是对象');
    const header = String(req.headers.authorization || '');
    const raw = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    let userId = raw ? resolveSession(raw) : null;
    const token = userId ? raw : null;
    const ip = (process.env.TRUST_PROXY === '1' && String(req.headers['x-real-ip'] || '')) || req.socket.remoteAddress || '';
    const auth: Auth = { userId: userId || '', token, ip, client: String(req.headers['user-agent'] || '').slice(0, 120) };
    if (!userId && url.pathname === '/api/public/records') return send(res, 200, { loggedIn: false });
    const publicAuthPaths = ['/api/auth/anonymous', '/api/auth/password/login', '/api/auth/password/reset', '/api/auth/password/recover', '/api/auth/logout'];
    const isPublicAuth = publicAuthPaths.includes(url.pathname) ||
      ((url.pathname === '/api/auth/email/send' || url.pathname === '/api/auth/sms/send') && body.purpose === 'reset_password');
    if (!userId && !isPublicAuth) {
      if (raw || AUTH_REQUIRED) return send(res, 401, { error: '登录已失效，请重新登录' });
      auth.userId = userId = defaultUserId();
    }
    const invoke = () => r.handler({ body, params, query: url.searchParams, auth });
    if (isPublicAuth || (method === 'DELETE' && url.pathname === '/api/account')) return send(res, 200, await invoke());
    if (!userId) return send(res, 401, { error: '请先获取会话' });
    const beforeConsent = ['/api/account', '/api/account/privacy', '/api/export', '/api/reset'];
    if (AUTH_REQUIRED && !beforeConsent.includes(url.pathname) && !getUser(userId)?.privacyAcceptedAt) {
      return send(res, 403, { error: '请先阅读并同意最新隐私政策' });
    }
    if (url.pathname.startsWith('/api/auth/')) return send(res, 200, await invoke());
    const result = await withUser(userId, async () => {
      const out = await r.handler({ emit:stream?writeEvent:undefined, body, params, query: url.searchParams, auth });
      // 有的接口改了数据但没显式保存：统一在请求结束时写一次（只写有变化的行）
      save();
      return out;
    });
    if (stream) { writeEvent({type:'done',...result as object}); return res.end(); }
    send(res, 200, result);
  } catch (err) {
    const e = err as Error & { status?: number };
    const status = e.status || (/不存在/.test(e.message) ? 404 : 500);
    if (status >= 500) console.error('请求处理失败', status, e.name);
    if (res.destroyed) return;
    if (res.headersSent) {
      writeEvent({type:'error',error:localizeError(status>=500?'对话中断，请刷新核对执行结果':e.message)});
      return res.end();
    }
    send(res, status, { error: status >= 500 && production && !(err instanceof HttpError) ? '服务暂不可用，请稍后再试' : e.message });
  }
  });
});
const bootstrappedAdmin = bootstrapPasswordAccount(process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD);
if (bootstrappedAdmin) {
  console.log(`[wayfinder] 已同步管理员密码账号：${(process.env.ADMIN_USERNAME || '').trim().toLowerCase()}`);
}
const host = process.env.HOST || '127.0.0.1';
server.listen(PORT, host, () => {
  console.log(`[life-copilot] API 运行在 http://${host}:${(server.address() as {port:number}).port}  大模型：${llmInfo.enabled ? llmInfo.model : '未配置（使用本地规则引擎）'}  数据库：${DB_FILE}`);
});

// 仅在本地 08:00 和 21:00 唤醒。错过时由读取状态补查，不重放旧提醒。
function scheduleChecks() {
  const clock=new Date();
  setTimeout(()=>{
    scheduleChecks();
    runChecks();
  }, nextRun(clock).getTime()-clock.getTime()).unref();
}
scheduleChecks();

function runChecks() {
  for (const id of listActiveUserIds()) {
    try {
      withUser(id, () => {
        if (AUTH_REQUIRED && !getUser(id)?.privacyAcceptedAt) return;
        rollPlans();
        catchUp();
        save();
      });
    } catch (e) {
      console.error('[scan]', id, e);
    }
  }
}

// 会话、预览与额度清理不扫描用户数据。
setInterval(() => {
  purgeExpired();
  sql().prepare('DELETE FROM plan_changes WHERE applied IS NULL AND created<?').run(Date.now()-1800000);
  sql().exec("DELETE FROM ai_usage WHERE day < date('now','-30 days')");
}, 60 * 60 * 1000);
