// 手写 canvas 折线图：航线图（计划 vs 实际）和模拟器的扇形区间图
const D = require('./date');

/** 取到 canvas 2d 上下文并按像素比缩放 */
function getCanvas(page, selector) {
  return new Promise((resolve) => {
    page.createSelectorQuery().select(selector).fields({ node: true, size: true }).exec((res) => {
      const r = res && res[0];
      if (!r || !r.node) return resolve(null);
      const dpr = (wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()).pixelRatio;
      const canvas = r.node;
      canvas.width = r.width * dpr;
      canvas.height = r.height * dpr;
      const ctx = canvas.getContext('2d');
      ctx.scale(dpr, dpr);
      resolve({ ctx, w: r.width, h: r.height });
    });
  });
}

function isDark() {
  const info = wx.getAppBaseInfo ? wx.getAppBaseInfo() : wx.getSystemInfoSync();
  return info.theme === 'dark';
}

/**
 * 通用折线图。series: [{ points: [[x0..1, y]], color, dash, width, band: [[x, lo, hi]] }]
 * yMin/yMax 为纵轴范围；yTicks: [{ v, label }]；xLabels: [{ x, label }]
 */
function drawLines(c, opt) {
  const { ctx, w, h } = c;
  const dark = isDark();
  const grid = dark ? 'rgba(255,255,255,0.12)' : 'rgba(60,60,67,0.12)';
  const text = dark ? 'rgba(235,235,245,0.6)' : 'rgba(60,60,67,0.6)';
  const left = opt.left || 8;
  const right = opt.right || 40;
  const top = 8;
  const bottom = 22;
  const pw = w - left - right;
  const ph = h - top - bottom;
  const { yMin = 0, yMax = 1 } = opt;
  const X = (x) => left + x * pw;
  const Y = (y) => top + ph - ((y - yMin) / (yMax - yMin || 1)) * ph;

  ctx.clearRect(0, 0, w, h);
  ctx.font = '10px -apple-system, PingFang SC, sans-serif';
  ctx.lineWidth = 1;
  (opt.yTicks || []).forEach((t) => {
    ctx.strokeStyle = grid;
    ctx.beginPath();
    ctx.moveTo(left, Y(t.v));
    ctx.lineTo(left + pw, Y(t.v));
    ctx.stroke();
    ctx.fillStyle = text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(t.label, left + pw + 6, Y(t.v));
  });
  (opt.xLabels || []).forEach((t, i, a) => {
    ctx.fillStyle = text;
    ctx.textAlign = i === 0 ? 'left' : i === a.length - 1 ? 'right' : 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(t.label, X(t.x), top + ph + 6);
  });

  opt.series.forEach((s) => {
    if (s.band && s.band.length) {
      ctx.beginPath();
      s.band.forEach(([x, , hi], i) => (i ? ctx.lineTo(X(x), Y(hi)) : ctx.moveTo(X(x), Y(hi))));
      for (let i = s.band.length - 1; i >= 0; i--) ctx.lineTo(X(s.band[i][0]), Y(s.band[i][1]));
      ctx.closePath();
      ctx.globalAlpha = 0.14;
      ctx.fillStyle = s.color;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    if (!s.points.length) return;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.width || 2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.setLineDash(s.dash || []);
    ctx.beginPath();
    s.points.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))));
    ctx.stroke();
    ctx.setLineDash([]);
    if (s.endDot) {
      const [x, y] = s.points[s.points.length - 1];
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(X(x), Y(y), 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

/** 航线图：虚线是计划应完成的比例，实线是实际完成的比例 */
function routeData(goal, today) {
  const start = goal.createdAt.slice(0, 10);
  const span = Math.max(1, D.diff(goal.deadline, start));
  const tasks = goal.tasks.filter((t) => !t.rescheduled);
  const total = Math.max(1, tasks.length);
  const nowIdx = Math.max(0, Math.min(span, D.diff(today, start)));
  const step = Math.max(1, Math.floor(span / 40));
  const plan = [];
  const real = [];
  for (let d = 0; d <= span; d += step) {
    const day = D.addDays(start, d);
    plan.push([d / span, tasks.filter((t) => t.due <= day).length / total]);
  }
  const idx = [];
  for (let d = 0; d <= nowIdx; d += step) idx.push(d);
  if (idx[idx.length - 1] !== nowIdx) idx.push(nowIdx);
  idx.forEach((d) => {
    const day = D.addDays(start, d);
    real.push([d / span, tasks.filter((t) => t.status === 'done' && (t.doneAt || t.due).slice(0, 10) <= day).length / total]);
  });
  return {
    series: [
      { points: plan, color: isDark() ? '#636366' : '#c7c7cc', dash: [4, 4], width: 2 },
      { points: real, color: '#07c160', width: 2.5, endDot: true },
    ],
    yTicks: [0, 0.5, 1].map((v) => ({ v, label: `${v * 100}%` })),
    xLabels: [0, 0.5, 1].map((x) => ({ x, label: D.label(D.addDays(start, Math.round(span * x))) })),
  };
}

async function drawRoute(page, selector, goal, today) {
  const c = await getCanvas(page, selector);
  if (c) drawLines(c, routeData(goal, today));
}

const SERIES = ['#06a05a', '#2a6ff0', '#d97c00', '#bf3a8f'];

/** 模拟器：每个方案画中位数线和 P10–P90 区间 */
async function drawFan(page, selector, series, years) {
  const c = await getCanvas(page, selector);
  if (!c || !series.length) return;
  let lo = Infinity;
  let hi = -Infinity;
  series.forEach((s) => s.p10.concat(s.p90).forEach((v) => { lo = Math.min(lo, v); hi = Math.max(hi, v); }));
  if (lo > 0) lo = 0;
  const pad = (hi - lo) * 0.06 || 1;
  hi += pad;
  const n = series[0].p50.length - 1 || 1;
  const fmt = (v) => (Math.abs(v) >= 100 ? `${Math.round(v)}` : v.toFixed(Math.abs(v) >= 10 ? 0 : 1));
  drawLines(c, {
    yMin: lo, yMax: hi, right: 44,
    yTicks: [lo, (lo + hi) / 2, hi - pad].map((v) => ({ v, label: fmt(v) })),
    xLabels: [0, 0.5, 1].map((x) => ({ x, label: x === 0 ? '现在' : `${Math.round(years * x)} 年` })),
    series: series.map((s, i) => ({
      color: SERIES[i % SERIES.length],
      width: 2.5,
      points: s.p50.map((v, k) => [k / n, v]),
      band: s.p10.map((v, k) => [k / n, v, s.p90[k]]),
    })),
  });
}

module.exports = { getCanvas, drawLines, drawRoute, drawFan, SERIES };
