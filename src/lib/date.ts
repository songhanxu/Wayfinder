// 日期工具：统一使用本地时区的 YYYY-MM-DD 字符串。

export function fmt(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parse(s: string): Date {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function today(): string {
  return fmt(new Date());
}

export function addDays(s: string, n: number): string {
  const d = parse(s);
  d.setDate(d.getDate() + n);
  return fmt(d);
}

export function diffDays(a: string, b: string): number {
  return Math.round((parse(a).getTime() - parse(b).getTime()) / 86400000);
}

/** 所在周的周一 */
export function weekStart(s: string): string {
  const d = parse(s);
  const wd = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - wd);
  return fmt(d);
}

export function addMonths(s: string, n: number): string {
  const d = parse(s);
  d.setMonth(d.getMonth() + n);
  return fmt(d);
}

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

export function label(s: string): string {
  const d = parse(s);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

export function weekday(s: string): string {
  return '周' + WEEK[parse(s).getDay()];
}

export function relative(s: string, base = today()): string {
  const n = diffDays(s, base);
  if (n === 0) return '今天';
  if (n === -1) return '昨天';
  if (n === 1) return '明天';
  if (n < 0 && n > -7) return `${-n} 天前`;
  if (n > 0 && n < 7) return `${n} 天后`;
  return label(s);
}
