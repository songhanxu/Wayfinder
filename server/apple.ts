// 零依赖 Sign in with Apple identityToken（RS256 JWT）校验。
// 从 Apple 官方 JWKS 拉取公钥并缓存，使用 Node 内置 crypto 校验签名、iss、aud 与 exp。

import { createPublicKey, verify as cryptoVerify, type JsonWebKey } from 'node:crypto';

export interface AppleClaims {
  sub: string;
  email?: string;
  emailVerified: boolean;
}

interface JwkEntry extends JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

const APPLE_ISS = 'https://appleid.apple.com';
const APPLE_JWKS_URL = 'https://appleid.apple.com/auth/keys';
const JWKS_TTL_MS = 3600_000;

let cachedKeys: JwkEntry[] = [];
let cachedAt = 0;

function allowedAudiences(): string[] {
  const raw = process.env.APPLE_CLIENT_ID || 'space.lushu.app';
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

function decodeJwtPart<T>(segment: string): T {
  const json = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(json) as T;
}

async function fetchAppleJwks(force = false): Promise<JwkEntry[]> {
  if (!force && cachedKeys.length && Date.now() - cachedAt < JWKS_TTL_MS) return cachedKeys;
  const res = await fetch(APPLE_JWKS_URL, { signal: AbortSignal.timeout(8_000) });
  if (!res.ok) throw Object.assign(new Error('无法连接 Apple 验证服务，请稍后再试'), { status: 502 });
  const data = (await res.json()) as { keys?: JwkEntry[] };
  if (!Array.isArray(data.keys) || !data.keys.length) {
    throw Object.assign(new Error('Apple 验证密钥格式异常'), { status: 502 });
  }
  cachedKeys = data.keys;
  cachedAt = Date.now();
  return cachedKeys;
}

/** 校验 Apple identityToken 并返回稳定的 sub 与可选邮箱 */
export async function verifyAppleIdentityToken(
  identityToken: string,
  opts: { testPublicKeyPem?: string } = {},
): Promise<AppleClaims> {
  const parts = String(identityToken || '').trim().split('.');
  if (parts.length !== 3) throw Object.assign(new Error('Apple 登录凭据无效'), { status: 400 });
  const [headerB64, payloadB64, sigB64] = parts;
  let header: { kid?: string; alg?: string };
  let payload: { iss?: string; aud?: string; exp?: number; sub?: string; email?: string; email_verified?: boolean | string };
  try {
    header = decodeJwtPart(headerB64);
    payload = decodeJwtPart(payloadB64);
  } catch {
    throw Object.assign(new Error('Apple 登录凭据解析失败'), { status: 400 });
  }

  if (header.alg !== 'RS256') throw Object.assign(new Error('不支持的 Apple 签名算法'), { status: 400 });
  if (payload.iss !== APPLE_ISS) throw Object.assign(new Error('Apple 登录签发方不匹配'), { status: 401 });
  const auds = allowedAudiences();
  if (!payload.aud || !auds.includes(payload.aud)) {
    throw Object.assign(new Error('Apple 登录应用标识不匹配'), { status: 401 });
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp < nowSec - 60) {
    throw Object.assign(new Error('Apple 登录凭据已过期，请重试'), { status: 401 });
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw Object.assign(new Error('Apple 登录缺少用户标识'), { status: 401 });
  }

  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
  const signature = Buffer.from(sigB64, 'base64url');

  const testPem = opts.testPublicKeyPem || process.env.APPLE_TEST_PUBLIC_KEY;
  if (testPem) {
    const ok = cryptoVerify('RSA-SHA256', signingInput, createPublicKey(testPem), signature);
    if (!ok) throw Object.assign(new Error('Apple 登录签名校验失败'), { status: 401 });
  } else {
    let keys = await fetchAppleJwks(false);
    let jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) {
      keys = await fetchAppleJwks(true);
      jwk = keys.find((k) => k.kid === header.kid);
    }
    if (!jwk) throw Object.assign(new Error('未找到对应的 Apple 验签密钥'), { status: 401 });
    const pubKey = createPublicKey({ key: jwk, format: 'jwk' });
    const ok = cryptoVerify('RSA-SHA256', signingInput, pubKey, signature);
    if (!ok) throw Object.assign(new Error('Apple 登录签名校验失败'), { status: 401 });
  }

  const email = typeof payload.email === 'string' && payload.email.includes('@') ? payload.email.trim().toLowerCase() : undefined;
  const emailVerified = payload.email_verified === true || payload.email_verified === 'true';
  return { sub: payload.sub, email, emailVerified };
}
