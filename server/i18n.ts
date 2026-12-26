// 请求级语言与时区上下文：按客户端 Accept-Language 与 X-Timezone 透传，零外部依赖。

import { AsyncLocalStorage } from 'node:async_hooks';

export type Locale = 'zh' | 'en';

interface LocaleCtx {
  locale: Locale;
  timeZone?: string;
}

const als = new AsyncLocalStorage<LocaleCtx>();

export function parseLocale(acceptLanguage?: string): Locale {
  if (!acceptLanguage) return 'zh';
  const primary = acceptLanguage.split(',')[0]?.trim().toLowerCase() || '';
  if (primary.startsWith('en')) return 'en';
  if (primary.startsWith('zh')) return 'zh';
  return 'en';
}

export function validTimeZone(tz?: string): string | undefined {
  if (!tz || tz.length > 64) return undefined;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return undefined;
  }
}

export function withLocale<T>(acceptLanguage: string | undefined, timeZone: string | undefined, fn: () => T): T {
  return als.run({ locale: parseLocale(acceptLanguage), timeZone: validTimeZone(timeZone) }, fn);
}

export function currentLocale(): Locale {
  return als.getStore()?.locale ?? 'zh';
}

export function isEnglish(): boolean {
  return currentLocale() === 'en';
}

export function currentTimeZone(): string | undefined {
  return als.getStore()?.timeZone;
}

/** 注入给大模型的输出语言约束；中文模式不额外增加 token */
export function languageInstruction(): string {
  if (!isEnglish()) return '';
  return '\n\nIMPORTANT LANGUAGE REQUIREMENT: The user interface is currently set to English. Write ALL user-facing text (replies, goal/milestone/task titles, feasibility verdicts, strengths/gaps/risks, summaries, insights, and reports) in natural, concise English.';
}

const ERROR_MAP: Record<string, string> = {
  '登录已失效，请重新登录': 'Session expired. Please sign in again.',
  '请先登录': 'Please sign in first.',
  '请先获取会话': 'Please start a session first.',
  '请先阅读并同意最新隐私政策': 'Please review and accept the latest Privacy Policy first.',
  '请先以访客身份同意用户协议和隐私政策': 'Please accept the Terms and Privacy Policy before registering.',
  '请输入账号和密码': 'Please enter your username and password.',
  '账号或密码不正确': 'Incorrect username or password.',
  '该账号不可用，请换一个': 'This username is unavailable. Please choose another.',
  '账号需以字母开头，使用 4–24 位英文字母、数字或下划线': 'Username must start with a letter and use 4–24 letters, digits, or underscores.',
  '密码需为 8–128 位，首尾空格不计入最低长度': 'Password must be 8–128 characters (leading/trailing spaces excluded).',
  '请输入当前密码': 'Please enter your current password.',
  '新密码需为 8–128 位，首尾空格不计入最低长度': 'New password must be 8–128 characters.',
  '新密码不能与当前密码相同': 'New password must differ from the current password.',
  '当前密码不正确或该账号未设置密码': 'Current password is incorrect or password login is not set for this account.',
  '请输入正确的邮箱地址': 'Please enter a valid email address.',
  '请输入正确的 11 位中国大陆手机号': 'Please enter a valid 11-digit mainland China phone number.',
  '验证码不对或已过期': 'Invalid or expired verification code.',
  '短信服务尚未开通': 'SMS verification is not configured on this server yet.',
  '邮件服务尚未开通': 'Email verification is not configured on this server yet.',
  '邮件服务尚未开通，暂时无法发送验证码': 'Email verification is not configured on this server yet.',
  '验证邮件发送失败，请稍后再试': 'Failed to send verification email. Please try again later.',
  '这个邮箱已经注册过了，请直接登录': 'This email is already registered. Please sign in instead.',
  '这个手机号已经注册过了，请直接登录': 'This phone number is already registered. Please sign in instead.',
  '这个账号已经被绑定了': 'This account identifier is already bound to another user.',
  '当前账号未绑定该邮箱或手机号': 'No account was found for this email or phone number.',
  '请先登录正式账号再绑定': 'Please sign in to a registered account before binding.',
  '发送太频繁，请稍后再试': 'Please wait a moment before requesting another code.',
  'Apple 登录凭据无效': 'Invalid Apple Sign-In credential.',
  'Apple 登录凭据已过期，请重试': 'Apple Sign-In credential expired. Please try again.',
  'Apple 登录签名校验失败': 'Failed to verify Apple Sign-In signature.',
  '无法连接 Apple 验证服务，请稍后再试': 'Unable to reach Apple verification servers. Please try again later.',
  '请填写目标': 'Please enter a goal.',
  '请选择一个未来的截止日期': 'Please choose a future deadline.',
  '每周投入需在 1–40 小时之间': 'Weekly hours must be between 1 and 40.',
  '目标截止日已过，请先调整截止日期再重新生成': 'Goal deadline has passed. Update the deadline before regenerating.',
  '请填写任务': 'Please enter a task title.',
  '请填写习惯': 'Please enter a habit title.',
  '内容不能为空': 'Content cannot be empty.',
  '请在账号设置中开启云端 AI': 'Please enable Cloud AI in Settings to use AI chat.',
  '云端 AI 暂未配置': 'Cloud AI is not configured on this server.',
  '云端 AI 未授权、繁忙或已达限额': 'Cloud AI is not authorized, busy, or has reached its daily limit.',
  '服务暂不可用，请稍后再试': 'Service temporarily unavailable. Please try again later.',
  '发送次数太多了，请稍后再试': 'Too many requests. Please try again later.',
  '接口不存在': 'Endpoint not found.',
};

export function localizeError(message: string): string {
  if (!isEnglish()) return message;
  if (ERROR_MAP[message]) return ERROR_MAP[message];
  const fixedMatch = /^固定截止日目标的任务不能排在截止日（(.+)）之后$/.exec(message);
  if (fixedMatch) return `Tasks for a fixed-deadline goal cannot be scheduled after ${fixedMatch[1]}.`;
  return message;
}
