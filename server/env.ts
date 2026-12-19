// 在读取任何服务配置之前加载本地环境，外部传入的变量始终优先。
import { existsSync } from 'node:fs';
if (process.env.LUSHU_TEST !== '1' && existsSync('.env')) process.loadEnvFile('.env');

export const production = process.env.NODE_ENV === 'production';
export const provider = process.env.LLM_PROVIDER?.trim() ||
  (!process.env.LLM_BASE_URL || process.env.LLM_BASE_URL === 'https://api.deepseek.com/v1' ? 'DeepSeek' : '');
export function limit(name: string, fallback: number) {
  const value = Number(process.env[name]?.trim() || fallback);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(name + ' 必须是非负整数');
  return value;
}
