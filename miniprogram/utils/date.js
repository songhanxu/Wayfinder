// 日期工具：统一用本地时区的 YYYY-MM-DD 字符串（与 iOS 的 DateUtil 对应）

const pad = (n) => String(n).padStart(2, '0');
const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s) => {
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
};
const today = () => fmt(new Date());
const addDays = (s, n) => {
  const d = parse(s);
  d.setDate(d.getDate() + n);
  return fmt(d);
};
const diff = (a, b) => Math.round((parse(a) - parse(b)) / 86400000);
const weekStart = (s) => addDays(s, -((parse(s).getDay() + 6) % 7));
const label = (s) => {
  const d = parse(s);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
};
const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const weekday = (s) => WEEK[parse(s).getDay()];
const relative = (s, base) => {
  const n = diff(s, base || today());
  if (n === 0) return '今天';
  if (n === -1) return '昨天';
  if (n === 1) return '明天';
  if (n < 0 && n > -7) return `${-n} 天前`;
  if (n > 0 && n < 7) return `${n} 天后`;
  return label(s);
};
const greeting = () => {
  const h = new Date().getHours();
  return h < 6 ? '夜深了' : h < 11 ? '早上好' : h < 14 ? '中午好' : h < 18 ? '下午好' : '晚上好';
};

module.exports = { fmt, parse, today, addDays, diff, weekStart, label, weekday, relative, greeting };
