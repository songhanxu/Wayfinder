// 账户的存取：注册、绑定登录方式、密码、登录态（token）、验证码、注销。

import { createHash, randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';
import { setting, setSetting, sql, tx } from './sqlite.ts';

/** 隐私政策、用户协议的版本号；改了内容就改这里，用户需要重新同意 */
export const PRIVACY_VERSION = '2026-12-25';

export type Provider = 'phone' | 'email' | 'password' | 'wechat' | 'wechat_mp' | 'apple';
export type CodePurpose = 'login' | 'bind' | 'reset_password';
export type UserRole = 'user' | 'admin';

export interface User {
  id: string;
  status: 'active' | 'disabled' | 'deleted';
  role: UserRole;
  activeSpace: 'main' | 'demo';
  createdAt: string;
  lastLoginAt: string | null;
  /** 还没登录的设备账户 */
  anonymous: boolean;
  privacyAcceptedAt: string | null;
}

export interface Identity {
  id: string;
  provider: Provider;
  identifier: string;
  verifiedAt: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

const nowIso = () => new Date().toISOString();
const newId = (prefix: string) => prefix + randomBytes(9).toString('base64url');
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** 统一登录标识的写法：手机号去空格并补 +86，邮箱小写 */
export function normalizeIdentifier(provider: Provider, raw: string): string {
  const s = raw.trim();
  if (provider === 'email') return s.toLowerCase();
  if (provider === 'phone') {
    const digits = s.replace(/[\s-]/g, '');
    if (/^1\d{10}$/.test(digits)) return '+86' + digits;
    return digits.startsWith('+') ? digits : '+' + digits;
  }
  if (provider === 'password') return s.toLowerCase();
  return s;
}

function toUser(r: Record<string, unknown> | undefined): User | null {
  if (!r) return null;
  return {
    id: String(r.id),
    status: r.status as User['status'],
    role: r.role === 'admin' ? 'admin' : 'user',
    activeSpace: r.active_space as User['activeSpace'],
    createdAt: String(r.created_at),
    lastLoginAt: (r.last_login_at as string) ?? null,
    anonymous: Number(r.is_anonymous) === 1,
    privacyAcceptedAt: r.privacy_version === PRIVACY_VERSION ? (r.privacy_accepted_at as string) ?? null : null,
  };
}

// ---------------- 账户 ----------------

/** 新建账户，同时建好自己的数据空间。没登录的设备账户是匿名的 */
export function createUser(opts: { anonymous?: boolean; deviceHash?: string } = {}): User {
  const db = sql();
  const id = newId('u_');
  const t = nowIso();
  tx(db, () => {
    db.prepare('INSERT INTO users (id, is_anonymous, device_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, opts.anonymous ? 1 : 0, opts.deviceHash ?? null, t, t);
    ensureSpace(id, 'main');
  });
  return getUser(id)!;
}

/** 同一台设备重复启动时拿到同一个匿名账户 */
export function findUserByDevice(deviceHash: string): User | null {
  return toUser(sql().prepare("SELECT * FROM users WHERE device_hash = ? AND is_anonymous = 1 AND status = 'active'").get(deviceHash) as Record<string, unknown> | undefined);
}

/** 匿名账户绑定了登录方式之后就不再是匿名账户 */
export function makeRegistered(userId: string) {
  // 同时解绑设备：之后这台设备没登录时会拿到一个新的空账户，不会看到这个账号的数据
  sql().prepare('UPDATE users SET is_anonymous = 0, device_hash = NULL, updated_at = ? WHERE id = ?').run(nowIso(), userId);
}

export function acceptPrivacy(userId: string, version: string) {
  sql().prepare('UPDATE users SET privacy_accepted_at = ?, privacy_version = ?, updated_at = ? WHERE id = ?').run(nowIso(), version, nowIso(), userId);
}

export function getUser(id: string): User | null {
  return toUser(sql().prepare("SELECT * FROM users WHERE id = ? AND status != 'deleted'").get(id) as Record<string, unknown> | undefined);
}

export function listActiveUserIds(): string[] {
  return (sql().prepare("SELECT id FROM users WHERE status = 'active'").all() as { id: string }[]).map((r) => r.id);
}

export function setActiveSpace(userId: string, kind: 'main' | 'demo') {
  sql().prepare('UPDATE users SET active_space = ?, updated_at = ? WHERE id = ?').run(kind, nowIso(), userId);
}

/** 注销：删除账户和它的全部数据（外键级联） */
export function deleteUser(userId: string) {
  const db = sql();
  tx(db, () => {
    db.prepare("DELETE FROM verification_codes WHERE target IN (SELECT identifier FROM user_identities WHERE user_id = ? AND provider IN ('phone','email'))").run(userId);
    db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    if (setting('default_user_id') === userId) db.prepare("DELETE FROM app_settings WHERE key = 'default_user_id'").run();
  });
}

/** 没登录的请求都算作这个本机账户。它被绑定了登录方式后就归那个人所有，之后没登录的请求换一个新的空账户 */
export function defaultUserId(): string {
  const id = setting('default_user_id');
  if (id && getUser(id) && listIdentities(id).length === 0) return id;
  const u = createUser();
  setSetting('default_user_id', u.id);
  return u.id;
}

/** 数据空间：每个账户一个 main、按需一个 demo */
export function ensureSpace(userId: string, kind: 'main' | 'demo'): string {
  const db = sql();
  const row = db.prepare('SELECT id FROM spaces WHERE user_id = ? AND kind = ?').get(userId, kind) as { id: string } | undefined;
  if (row) return row.id;
  const id = newId('s_');
  const t = nowIso();
  db.prepare('INSERT INTO spaces (id, user_id, kind, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, userId, kind, t, t);
  return id;
}

// ---------------- 登录方式 ----------------

export function findUserByIdentity(provider: Provider, identifier: string): User | null {
  const r = sql()
    .prepare("SELECT u.* FROM user_identities i JOIN users u ON u.id = i.user_id WHERE i.provider = ? AND i.identifier = ? AND u.status != 'deleted'")
    .get(provider, normalizeIdentifier(provider, identifier)) as Record<string, unknown> | undefined;
  return toUser(r);
}

export function listIdentities(userId: string): Identity[] {
  return (sql().prepare('SELECT * FROM user_identities WHERE user_id = ? ORDER BY created_at').all(userId) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    provider: r.provider as Provider,
    identifier: String(r.identifier),
    verifiedAt: (r.verified_at as string) ?? null,
    createdAt: String(r.created_at),
    lastUsedAt: (r.last_used_at as string) ?? null,
  }));
}

/** 给账户绑定一种登录方式；已被别的账户占用时抛错 */
export function addIdentity(userId: string, provider: Provider, identifier: string, opts: { password?: string; verified?: boolean; meta?: unknown } = {}): Identity {
  const id = newId('i_');
  const value = normalizeIdentifier(provider, identifier);
  const owner = findUserByIdentity(provider, value);
  if (owner && owner.id !== userId) throw Object.assign(new Error('这个账号已经被绑定了'), { status: 409 });
  const t = nowIso();
  sql()
    .prepare(
      `INSERT INTO user_identities (id, user_id, provider, identifier, secret_hash, meta, verified_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(provider, identifier) DO UPDATE SET secret_hash = COALESCE(excluded.secret_hash, secret_hash), meta = COALESCE(excluded.meta, meta), verified_at = COALESCE(excluded.verified_at, verified_at)`,
    )
    .run(id, userId, provider, value, opts.password ? hashPassword(opts.password) : null, opts.meta === undefined ? null : JSON.stringify(opts.meta), opts.verified ? t : null, t);
  return listIdentities(userId).find((i) => i.provider === provider && i.identifier === value)!;
}

export function removeIdentity(userId: string, identityId: string) {
  const left = listIdentities(userId);
  if (left.length <= 1) throw Object.assign(new Error('至少要保留一种登录方式'), { status: 400 });
  sql().prepare('DELETE FROM user_identities WHERE id = ? AND user_id = ?').run(identityId, userId);
}

/** 第三方登录（微信、Apple）或验证码登录：有就登录，没有就注册 */
export function findOrCreateByIdentity(provider: Provider, identifier: string, meta?: unknown): { user: User; created: boolean } {
  return tx(sql(), () => {
    const found = findUserByIdentity(provider, identifier);
    if (found) return { user: found, created: false };
    const user = createUser();
    addIdentity(user.id, provider, identifier, { verified: true, meta });
    return { user, created: true };
  });
}

// ---------------- 密码 ----------------

export function hashPassword(password: string): string {
  if (password.length < 8) throw Object.assign(new Error('密码至少 8 位'), { status: 400 });
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export function verifyPassword(password: string, stored: string | null): boolean {
  const [alg, salt, hash] = (stored || '').split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  const actual = scryptSync(password, Buffer.from(salt, 'base64url'), expected.length, { N: 16384, r: 8, p: 1 });
  return timingSafeEqual(actual, expected);
}

/** 用户名/邮箱 + 密码登录；失败返回 null（不区分账号不存在还是密码错） */
export function loginWithPassword(identifier: string, password: string): User | null {
  for (const provider of ['password', 'email', 'phone'] as Provider[]) {
    const r = sql()
      .prepare("SELECT i.user_id, i.secret_hash FROM user_identities i JOIN users u ON u.id = i.user_id WHERE i.provider = ? AND i.identifier = ? AND u.status = 'active'")
      .get(provider, normalizeIdentifier(provider, identifier)) as { user_id: string; secret_hash: string | null } | undefined;
    if (r && verifyPassword(password, r.secret_hash)) return getUser(r.user_id);
  }
  return null;
}

export function setPassword(userId: string, provider: Provider, identifier: string, password: string) {
  sql().prepare('UPDATE user_identities SET secret_hash = ? WHERE user_id = ? AND provider = ? AND identifier = ?').run(hashPassword(password), userId, provider, normalizeIdentifier(provider, identifier));
}

export function hasPassword(userId: string): boolean {
  const row = sql()
    .prepare('SELECT 1 AS ok FROM user_identities WHERE user_id = ? AND secret_hash IS NOT NULL LIMIT 1')
    .get(userId) as { ok: number } | undefined;
  return Boolean(row);
}

/** 校验旧密码并修改当前账户的密码登录凭据；返回是否成功 */
export function changePassword(userId: string, currentPassword: string, newPassword: string): boolean {
  const rows = sql()
    .prepare('SELECT id, provider, identifier, secret_hash FROM user_identities WHERE user_id = ? AND secret_hash IS NOT NULL')
    .all(userId) as { id: string; provider: Provider; identifier: string; secret_hash: string | null }[];
  if (!rows.length || !rows.some((r) => verifyPassword(currentPassword, r.secret_hash))) return false;
  const hashed = hashPassword(newPassword);
  sql().prepare('UPDATE user_identities SET secret_hash = ? WHERE user_id = ? AND secret_hash IS NOT NULL').run(hashed, userId);
  sql().prepare('DELETE FROM recovery_codes WHERE user_id=?').run(userId);
  return true;
}

/** 通过已验证的邮箱或手机号重置密码，并吊销该账号全部设备会话 */
export function resetPasswordByIdentity(provider: 'email' | 'phone', identifier: string, newPassword: string): boolean {
  const normalized = normalizeIdentifier(provider, identifier);
  return tx(sql(), () => {
    const user = findUserByIdentity(provider, normalized);
    if (!user || user.status !== 'active') return false;
    const hashed = hashPassword(newPassword);
    sql().prepare('UPDATE user_identities SET secret_hash = ? WHERE user_id = ? AND provider = ? AND identifier = ?').run(hashed, user.id, provider, normalized);
    sql().prepare('UPDATE user_identities SET secret_hash = ? WHERE user_id = ? AND secret_hash IS NOT NULL').run(hashed, user.id);
    sql().prepare('DELETE FROM recovery_codes WHERE user_id=?').run(user.id);
    revokeAllSessions(user.id);
    return true;
  });
}

export function setUserRole(userId: string, role: UserRole) {
  sql().prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?').run(role, nowIso(), userId);
}

/** 启动时按环境变量创建或同步管理员密码账号（密码仅通过 .env 传入，不写入代码库） */
export function bootstrapPasswordAccount(rawUsername?: string, rawPassword?: string): User | null {
  const username = (rawUsername || '').trim().toLowerCase();
  const password = (rawPassword || '').trim();
  if (!username || !password) return null;
  return tx(sql(), () => {
    const existing = findUserByIdentity('password', username);
    if (existing) {
      if (existing.role !== 'admin') throw new Error('管理员账号与普通用户重名，请更换 ADMIN_USERNAME');
      setPassword(existing.id, 'password', username, password);
      makeRegistered(existing.id);
      setUserRole(existing.id, 'admin');
      if (!existing.privacyAcceptedAt) acceptPrivacy(existing.id, PRIVACY_VERSION);
      return getUser(existing.id)!;
    }
    const user = createUser();
    addIdentity(user.id, 'password', username, { password, verified: true });
    makeRegistered(user.id);
    setUserRole(user.id, 'admin');
    acceptPrivacy(user.id, PRIVACY_VERSION);
    return getUser(user.id)!;
  });
}

// ---------------- 登录态 ----------------

const SESSION_DAYS = 60;

/** 登录成功后调用：返回给客户端的 token 只出现这一次 */
export function createSession(userId: string, info: { client?: string; ip?: string } = {}): { token: string; expiresAt: string } {
  const token = randomBytes(32).toString('base64url');
  const t = new Date();
  const expiresAt = new Date(t.getTime() + SESSION_DAYS * 86400_000).toISOString();
  const db = sql();
  db.prepare('INSERT INTO sessions (id, user_id, token_hash, client, ip, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    newId('ses_'), userId, sha256(token), info.client?.slice(0, 120) ?? null, info.ip ?? null, t.toISOString(), t.toISOString(), expiresAt,
  );
  db.prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?').run(t.toISOString(), t.toISOString(), userId);
  return { token, expiresAt };
}

/** 校验 token，返回账户 id；过期、注销或账户停用返回 null。活跃会话自动续期 */
export function resolveSession(token: string): string | null {
  if (!token) return null;
  const db = sql();
  const r = db
    .prepare("SELECT s.id, s.user_id, s.expires_at, s.last_seen_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.revoked_at IS NULL AND u.status = 'active'")
    .get(sha256(token)) as { id: string; user_id: string; expires_at: string; last_seen_at: string } | undefined;
  if (!r || r.expires_at < new Date().toISOString()) return null;
  // 每小时最多写一次，避免每个请求都写库
  if (Date.now() - Date.parse(r.last_seen_at) > 3600_000) {
    db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?').run(new Date().toISOString(), new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString(), r.id);
  }
  return r.user_id;
}

export function revokeSession(token: string) {
  sql().prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL').run(nowIso(), sha256(token));
}

/** 改密码、注销、发现异常时：让这个账户在所有设备上退出 */
export function revokeAllSessions(userId: string) {
  sql().prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(nowIso(), userId);
}

// ---------------- 验证码 ----------------

const CODE_TTL_MS = 5 * 60_000;
const CODE_MAX_ATTEMPTS = 5;

/** 生成 6 位验证码，返回明文交给短信/邮件服务发送；60 秒内不重复发 */
export function issueCode(target: string, purpose: CodePurpose): string {
  const db = sql();
  const last = db.prepare('SELECT created_at FROM verification_codes WHERE target = ? AND purpose = ? ORDER BY created_at DESC LIMIT 1').get(target, purpose) as { created_at: string } | undefined;
  if (last && Date.now() - Date.parse(last.created_at) < 60_000) throw Object.assign(new Error('发送太频繁，请稍后再试'), { status: 429 });
  db.prepare('UPDATE verification_codes SET consumed_at = ? WHERE target = ? AND purpose = ? AND consumed_at IS NULL').run(nowIso(), target, purpose);
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const t = new Date();
  db.prepare('INSERT INTO verification_codes (id, target, purpose, code_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    newId('vc_'), target, purpose, sha256(`${target}:${code}`), t.toISOString(), new Date(t.getTime() + CODE_TTL_MS).toISOString(),
  );
  return code;
}

/** 校验验证码；成功后作废，失败超过 5 次也作废 */
export function verifyCode(target: string, purpose: CodePurpose, code: string): boolean {
  const db = sql();
  const r = db
    .prepare('SELECT id, code_hash, attempts, expires_at FROM verification_codes WHERE target = ? AND purpose = ? AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1')
    .get(target, purpose) as { id: string; code_hash: string; attempts: number; expires_at: string } | undefined;
  if (!r || r.expires_at < new Date().toISOString() || r.attempts >= CODE_MAX_ATTEMPTS) return false;
  const ok = sha256(`${target}:${code.trim()}`) === r.code_hash;
  db.prepare(ok ? 'UPDATE verification_codes SET consumed_at = ? WHERE id = ?' : 'UPDATE verification_codes SET attempts = attempts + 1 WHERE id = ? AND ? IS NOT NULL').run(...(ok ? [nowIso(), r.id] : [r.id, 1]));
  return ok;
}

/** 定期清理过期的验证码和登录态 */
export function purgeExpired() {
  const t = new Date().toISOString();
  const week = new Date(Date.now() - 7 * 86400_000).toISOString();
  sql().prepare('DELETE FROM verification_codes WHERE expires_at < ?').run(week);
  sql().prepare('DELETE FROM sessions WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)').run(t, week);
}


export function issueRecoveryCode(userId: string, password: string) {
  const row = sql().prepare("SELECT secret_hash FROM user_identities WHERE user_id=? AND provider='password'")
    .get(userId) as {secret_hash:string} | undefined;
  if (!row || !verifyPassword(password,row.secret_hash)) return null;
  const code = randomBytes(24).toString('base64url');
  sql().prepare('INSERT OR REPLACE INTO recovery_codes(user_id,digest) VALUES(?,?)')
    .run(userId,createHash('sha256').update(code).digest('hex'));
  return code;
}

export function recoverAccount(username: string, code: string, password: string) {
  const digest = createHash('sha256').update(code).digest('hex');
  return tx(sql(),()=>{
    const user = findUserByIdentity('password', username);
    if (!user || user.status !== 'active' || user.role !== 'user') return false;
    if (!sql().prepare('DELETE FROM recovery_codes WHERE user_id=? AND digest=?').run(user.id,digest).changes) return false;
    setPassword(user.id,'password',username,password);
    revokeAllSessions(user.id);
    return true;
  });
}
