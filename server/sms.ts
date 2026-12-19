// 短信发送。配置了腾讯云短信就真的发；没配置时是开发模式：验证码打印到服务器日志，并在接口里返回 devCode。
//
// 需要的环境变量（写在 .env）：
//   TENCENT_SECRET_ID / TENCENT_SECRET_KEY   腾讯云 API 密钥
//   SMS_SDK_APP_ID                           短信应用 SdkAppId
//   SMS_SIGN_NAME                            已审核通过的短信签名
//   SMS_TEMPLATE_ID                          验证码模板 ID，模板形如“您的验证码为{1}，{2}分钟内有效。”
//   SMS_REGION（可选，默认 ap-guangzhou）

import { production } from './env.ts';
import { createHash, createHmac } from 'node:crypto';

const cfg = {
  secretId: process.env.TENCENT_SECRET_ID || '',
  secretKey: process.env.TENCENT_SECRET_KEY || '',
  appId: process.env.SMS_SDK_APP_ID || '',
  sign: process.env.SMS_SIGN_NAME || '',
  template: process.env.SMS_TEMPLATE_ID || '',
  region: process.env.SMS_REGION || 'ap-guangzhou',
};

export const smsConfigured = Boolean(cfg.secretId && cfg.secretKey && cfg.appId && cfg.sign && cfg.template);

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const hmac = (key: Buffer | string, s: string) => createHmac('sha256', key).update(s).digest();

/** 腾讯云 API 3.0 签名（TC3-HMAC-SHA256） */
async function tencentCall(action: string, payload: object): Promise<any> {
  const host = 'sms.tencentcloudapi.com';
  const body = JSON.stringify(payload);
  const ts = Math.floor(Date.now() / 1000);
  const date = new Date(ts * 1000).toISOString().slice(0, 10);
  const canonical = ['POST', '/', '', `content-type:application/json; charset=utf-8\nhost:${host}\n`, 'content-type;host', sha256(body)].join('\n');
  const scope = `${date}/sms/tc3_request`;
  const toSign = ['TC3-HMAC-SHA256', ts, scope, sha256(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`TC3${cfg.secretKey}`, date), 'sms'), 'tc3_request'), toSign).toString('hex');
  const res = await fetch(`https://${host}`, {
    method: 'POST',
    headers: {
      Authorization: `TC3-HMAC-SHA256 Credential=${cfg.secretId}/${scope}, SignedHeaders=content-type;host, Signature=${key}`,
      'Content-Type': 'application/json; charset=utf-8',
      Host: host,
      'X-TC-Action': action,
      'X-TC-Version': '2021-01-11',
      'X-TC-Timestamp': String(ts),
      'X-TC-Region': cfg.region,
    },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  return res.json();
}

/** 发送验证码。开发模式下返回 { dev: true }，调用方把验证码回给客户端 */
export async function sendLoginCode(phone: string, code: string, minutes: number): Promise<{ dev: boolean }> {
  if (!smsConfigured && production) {
    throw Object.assign(new Error('短信服务还没配置，暂时无法发送验证码'), { status: 503 });
  }
  if (!smsConfigured) {
    return { dev: true };
  }
  const r = await tencentCall('SendSms', {
    PhoneNumberSet: [phone],
    SmsSdkAppId: cfg.appId,
    SignName: cfg.sign,
    TemplateId: cfg.template,
    TemplateParamSet: [code, String(minutes)],
  });
  const status = r?.Response?.SendStatusSet?.[0];
  if (r?.Response?.Error || status?.Code !== 'Ok') {
    console.error('[sms] 发送失败', r?.Response?.Error?.Code || status?.Code || 'unknown');
    throw Object.assign(new Error('短信发送失败，请稍后再试'), { status: 502 });
  }
  return { dev: false };
}
