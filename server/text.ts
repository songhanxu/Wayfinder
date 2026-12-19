// 中文文本的轻量规则工具，用于没有大模型时的兜底分析。

const STOP = new Set('的了在是我你他她它们和与及或就都也还要会能把被让给对从到这那一个上下不没有什么怎么今天昨天明天'.split(''));

/** 中文二元组，用于粗粒度的语义重叠判断 */
export function bigrams(text: string): Set<string> {
  const clean = text.replace(/[^一-龥a-zA-Z0-9]/g, ' ');
  const out = new Set<string>();
  for (const seg of clean.split(/\s+/)) {
    if (/^[a-zA-Z0-9]+$/.test(seg)) {
      if (seg.length > 1) out.add(seg.toLowerCase());
      continue;
    }
    for (let i = 0; i < seg.length - 1; i++) {
      const g = seg.slice(i, i + 2);
      if (!STOP.has(g[0]) || !STOP.has(g[1])) out.add(g);
    }
  }
  return out;
}

export function overlap(a: string, b: string): number {
  const A = bigrams(a);
  let n = 0;
  for (const g of bigrams(b)) if (A.has(g)) n++;
  return n;
}

export function countHits(text: string, words: string[]): number {
  return words.reduce((n, w) => n + (text.includes(w) ? 1 : 0), 0);
}

export const POSITIVE = ['开心', '顺利', '不错', '满足', '高兴', '充实', '有成就感', '轻松', '放松', '进步', '舒服', '很棒', '搞定', '被表扬', '愉快'];
export const NEGATIVE = ['累', '烦', '焦虑', '难过', '郁闷', '崩溃', '失眠', '生气', '委屈', '沮丧', '没心情', '疲惫', '低落', '心累', '不开心', '烦躁'];
export const STRESS = ['压力', '加班', 'deadline', 'ddl', '赶', '分歧', '吵', '催', '紧张', '来不及', '被骂', '背锅', '熬夜', '延期', '绩效'];

export const STRESS_SOURCES: Record<string, string[]> = {
  工作: ['工作', '加班', '开会', '项目', '领导', '老板', '同事', '需求', '上线', '绩效', '汇报', '延期'],
  人际: ['分歧', '吵', '误会', '朋友', '关系', '矛盾', '同事'],
  学习: ['学习', '复习', '考试', '刷题', '课程', '读书'],
  健康: ['生病', '头疼', '失眠', '身体', '感冒', '腰', '胃', '膝盖', '酸痛', '受伤'],
  家庭: ['家里', '父母', '爸妈', '对象', '孩子', '家人'],
  财务: ['钱', '房贷', '花销', '工资', '存款', '理财', '亏'],
};

export function sentences(text: string): string[] {
  return text
    .split(/[。！？!?\n；;]/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);
}

const CN_NUM: Record<string, number> = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12 };

function toNum(s: string): number {
  return /^\d+$/.test(s) ? Number(s) : CN_NUM[s] ?? NaN;
}

/** 从口语里识别入睡/起床时间，例如“一点多才睡”“7 点半起床” */
export function parseSleep(text: string): { bedtime?: string; wake?: string; late: boolean } | undefined {
  const t = text.replace(/\s/g, '');
  const bed = t.match(/(凌晨|晚上|夜里)?(\d{1,2}|十[一二]?|[一二两三四五六七八九])点(半|多)?[^，。,]{0,4}(才睡|睡觉|睡着|入睡|睡|上床)/);
  const wake = t.match(/(早上|早晨|上午)?(\d{1,2}|十[一二]?|[一二两三四五六七八九])点(半|多)?[^，。,]{0,4}(起床|才起|醒|起)/);
  let bedtime: string | undefined;
  let late = /熬夜|通宵|失眠|睡得(很)?晚|晚睡/.test(t);
  if (bed) {
    let h = toNum(bed[2]);
    if (!Number.isNaN(h)) {
      if (bed[1] === '晚上' && h >= 6 && h < 12) h += 12;
      if (!bed[1] && h >= 6 && h <= 11) h += 12;
      const m = bed[3] === '半' ? 30 : bed[3] === '多' ? 15 : 0;
      bedtime = `${String(h % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      if (h % 24 < 5 || (h === 23 && m >= 30)) late = true;
    }
  }
  let wakeAt: string | undefined;
  if (wake) {
    const h = toNum(wake[2]);
    if (!Number.isNaN(h) && h <= 12) wakeAt = `${String(h).padStart(2, '0')}:${wake[3] === '半' ? '30' : wake[3] === '多' ? '15' : '00'}`;
  }
  if (!bedtime && !wakeAt && !late) return undefined;
  return { bedtime, wake: wakeAt, late };
}

/** 把 "00:40" 这类入睡时间换算成“距离 0 点的分钟数”，跨夜时间为正，22 点为 -120 */
export function bedMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  const mins = h * 60 + m;
  return h < 12 ? mins : mins - 24 * 60;
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}
