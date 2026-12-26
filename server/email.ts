// 零依赖邮件验证码发送：支持标准 SMTP（SSL 465 / STARTTLS 587）或 Resend HTTP API。
// 未配置时在非生产环境返回 { dev: true } 以便本地开发和测试；生产环境返回 503。
//
// 环境变量（与 WiseInvest 对齐）：
//   SMTP_HOST      如 smtp.qq.com / smtp.163.com / smtp.exmail.qq.com / smtp.resend.com
//   SMTP_PORT      465（SSL）或 587（STARTTLS）
//   SMTP_USERNAME  发信账号（通常为邮箱地址；Resend 填 resend）
//   SMTP_PASSWORD  SMTP 授权码 / App Password（不是邮箱登录密码）
//   SMTP_FROM      发件人地址（默认取 SMTP_USERNAME，可写 "路书 Wayfinder <noreply@lushu.space>"）
//   SMTP_TLS_MODE  可选：ssl | starttls（留空按端口自动判断：465 用 ssl，其余用 starttls）
//   RESEND_API_KEY 可选：若填了 Resend API Key，则优先走 HTTPS API 发信

import { connect as netConnect, type Socket } from 'node:net';
import { connect as tlsConnect, type TLSSocket } from 'node:tls';
import { production } from './env.ts';
import type { CodePurpose } from './store/accounts.ts';
import type { Locale } from './i18n.ts';

function smtpCfg() {
  const host = (process.env.SMTP_HOST || '').trim();
  const port = Number(process.env.SMTP_PORT || 465);
  const username = (process.env.SMTP_USERNAME || '').trim();
  const password = (process.env.SMTP_PASSWORD || '').trim();
  const from = (process.env.SMTP_FROM || username).trim();
  const tlsMode = (process.env.SMTP_TLS_MODE || (port === 465 ? 'ssl' : 'starttls')).trim().toLowerCase();
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  return { host, port, username, password, from, tlsMode, resendKey };
}

export function isEmailConfigured(): boolean {
  const c = smtpCfg();
  if (c.resendKey && c.from) return true;
  return Boolean(c.host && c.port && c.username && c.password && c.from);
}

export const emailConfigured = isEmailConfigured();

function extractAddress(from: string): string {
  const m = /<([^>]+)>/.exec(from);
  return (m ? m[1] : from).trim();
}

function encodeMimeHeader(text: string): string {
  return /^[\x20-\x7e]+$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text, 'utf8').toString('base64')}?=`;
}

function buildContent(code: string, minutes: number, purpose: CodePurpose, locale: Locale): { subject: string; text: string } {
  if (locale === 'en') {
    const action = purpose === 'reset_password' ? 'reset your password' : purpose === 'bind' ? 'verify your email address' : 'sign in or register';
    return {
      subject: `[Wayfinder] Your verification code: ${code}`,
      text: `Your Wayfinder verification code to ${action} is:\n\n  ${code}\n\nThis code expires in ${minutes} minutes. If you did not request it, you can safely ignore this email.\n`,
    };
  }
  const action = purpose === 'reset_password' ? '重置密码' : purpose === 'bind' ? '绑定邮箱' : '注册或登录';
  return {
    subject: `【路书】验证码 ${code}`,
    text: `你正在路书（Wayfinder）进行${action}，本次验证码为：\n\n  ${code}\n\n验证码 ${minutes} 分钟内有效，请勿向他人泄露。如非本人操作，请忽略此邮件。\n`,
  };
}

class SmtpConn {
  private sock: Socket | TLSSocket;
  private buf = '';
  private waiters: { resolve: (line: string) => void; reject: (err: Error) => void }[] = [];
  private closedErr: Error | null = null;

  constructor(sock: Socket | TLSSocket) {
    this.sock = sock;
    this.attach(sock);
  }

  private attach(sock: Socket | TLSSocket) {
    sock.setEncoding('utf8');
    sock.setTimeout(12_000, () => sock.destroy(new Error('SMTP 连接超时')));
    sock.on('data', (chunk: string) => {
      this.buf += chunk;
      this.flush();
    });
    sock.on('error', (err) => this.fail(err));
    sock.on('close', () => this.fail(new Error('SMTP 连接意外断开')));
  }

  private fail(err: Error) {
    this.closedErr = err;
    while (this.waiters.length) this.waiters.shift()!.reject(err);
  }

  private flush() {
    while (this.waiters.length) {
      const lines = this.buf.split('\r\n');
      if (lines.length < 2) return;
      // SMTP 多行响应形如 "250-..."，最后一行是 "250 ..."
      let endIdx = -1;
      for (let i = 0; i < lines.length - 1; i++) {
        if (/^\d{3} /.test(lines[i])) {
          endIdx = i;
          break;
        }
      }
      if (endIdx < 0) return;
      const resp = lines.slice(0, endIdx + 1).join('\n');
      this.buf = lines.slice(endIdx + 1).join('\r\n');
      this.waiters.shift()!.resolve(resp);
    }
  }

  readResp(): Promise<string> {
    if (this.closedErr) return Promise.reject(this.closedErr);
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
      this.flush();
    });
  }

  async cmd(line: string, expectedCodes: number[]): Promise<string> {
    this.sock.write(line + '\r\n');
    const resp = await this.readResp();
    const code = Number(resp.slice(0, 3));
    if (!expectedCodes.includes(code)) {
      throw new Error(`SMTP ${code}: ${resp.split('\n').pop() || 'unexpected response'}`);
    }
    return resp;
  }

  async upgradeTls(servername: string): Promise<void> {
    this.sock.removeAllListeners('data');
    this.sock.removeAllListeners('error');
    this.sock.removeAllListeners('close');
    const upgraded = await new Promise<TLSSocket>((resolve, reject) => {
      const t = tlsConnect({ socket: this.sock as Socket, servername, minVersion: 'TLSv1.2' }, () => resolve(t));
      t.once('error', reject);
    });
    this.sock = upgraded;
    this.buf = '';
    this.attach(upgraded);
  }

  close() {
    try { this.sock.end(); } catch {}
  }
}

async function sendViaSmtp(to: string, subject: string, text: string): Promise<void> {
  const c = smtpCfg();
  const sock = await new Promise<Socket | TLSSocket>((resolve, reject) => {
    const s = c.tlsMode === 'ssl'
      ? tlsConnect({ host: c.host, port: c.port, servername: c.host, minVersion: 'TLSv1.2' }, () => resolve(s))
      : netConnect({ host: c.host, port: c.port }, () => resolve(s));
    s.setTimeout(12_000, () => s.destroy(new Error('SMTP 连接超时')));
    s.once('error', reject);
  });

  const conn = new SmtpConn(sock);
  try {
    const greeting = await conn.readResp();
    if (!greeting.startsWith('220')) throw new Error('SMTP greeting failed');
    const ehloHost = 'lushu.space';
    await conn.cmd(`EHLO ${ehloHost}`, [250]);
    if (c.tlsMode !== 'ssl') {
      await conn.cmd('STARTTLS', [220]);
      await conn.upgradeTls(c.host);
      await conn.cmd(`EHLO ${ehloHost}`, [250]);
    }
    await conn.cmd('AUTH LOGIN', [334]);
    await conn.cmd(Buffer.from(c.username, 'utf8').toString('base64'), [334]);
    await conn.cmd(Buffer.from(c.password, 'utf8').toString('base64'), [235]);

    const fromAddr = extractAddress(c.from);
    await conn.cmd(`MAIL FROM:<${fromAddr}>`, [250]);
    await conn.cmd(`RCPT TO:<${to}>`, [250, 251]);
    await conn.cmd('DATA', [354]);

    const bodyB64 = Buffer.from(text, 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n');
    const mime = [
      `From: ${c.from}`,
      `To: <${to}>`,
      `Subject: ${encodeMimeHeader(subject)}`,
      `Date: ${new Date().toUTCString()}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      bodyB64,
      '.',
    ].join('\r\n');
    await conn.cmd(mime, [250]);
    try { await conn.cmd('QUIT', [221]); } catch {}
  } finally {
    conn.close();
  }
}

async function sendViaResend(to: string, subject: string, text: string): Promise<void> {
  const c = smtpCfg();
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${c.resendKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: c.from, to: [to], subject, text }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Resend HTTP ${res.status}: ${detail.slice(0, 120)}`);
  }
}

/** 发送邮箱验证码。开发模式未配置时返回 { dev: true } */
export async function sendEmailCode(email: string, code: string, minutes: number, purpose: CodePurpose, locale: Locale): Promise<{ dev: boolean }> {
  if (!isEmailConfigured() && production) {
    throw Object.assign(new Error('邮件服务尚未开通，暂时无法发送验证码'), { status: 503 });
  }
  if (!isEmailConfigured()) {
    return { dev: true };
  }
  const { subject, text } = buildContent(code, minutes, purpose, locale);
  try {
    if (smtpCfg().resendKey) await sendViaResend(email, subject, text);
    else await sendViaSmtp(email, subject, text);
    return { dev: false };
  } catch (err) {
    console.error('[email] 发送失败', (err as Error).message);
    throw Object.assign(new Error('验证邮件发送失败，请稍后再试'), { status: 502 });
  }
}
