import { useRef, useState, type ReactNode } from 'react';
import type { Goal, SimSeries } from '../lib/types';
import { diffDays, addDays, label } from '../lib/date';

/** 分类色板（已通过色弱与对比度校验），按固定顺序分配，不循环 */
export const SERIES = ['#06a05a', '#2a6ff0', '#d97c00', '#bf3a8f'];

function useHover(width: number, count: number, padL: number, padR: number) {
  const ref = useRef<SVGSVGElement>(null);
  const [i, setI] = useState<number | null>(null);
  const onMove = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * width;
    const t = (x - padL) / (width - padL - padR);
    setI(Math.max(0, Math.min(count - 1, Math.round(t * (count - 1)))));
  };
  return { ref, i, onMove, onLeave: () => setI(null) };
}

function Tip({ x, y, w, children, dark }: { x: number; y: number; w: number; children: ReactNode; dark?: boolean }) {
  const left = Math.min(Math.max(x - 70, 0), w - 140);
  return (
    <div
      style={{
        position: 'absolute', left: `${(left / w) * 100}%`, top: y, width: 140, pointerEvents: 'none',
        background: 'rgba(28,28,30,0.92)', color: '#fff',
        borderRadius: 8, padding: '6px 9px', fontSize: 12, lineHeight: 1.5, zIndex: 2,
      }}
    >
      {children}
    </div>
  );
}

// ---------------- 航线图：计划进度 vs 实际进度 ----------------

export function RouteChart({ goal, today }: { goal: Goal; today: string }) {
  const W = 340, H = 150, L = 4, R = 4, T = 14, B = 22;
  const start = goal.createdAt.slice(0, 10);
  const span = Math.max(1, diffDays(goal.deadline, start));
  const tasks = goal.tasks.filter((t) => !t.rescheduled);
  const total = Math.max(1, tasks.length);
  const days = Array.from({ length: span + 1 }, (_, d) => addDays(start, d));
  const sorted = [...tasks].sort((a, b) => a.due.localeCompare(b.due));
  const planned = days.map((d) => sorted.filter((t) => t.due <= d).length / total);
  const nowIdx = Math.max(0, Math.min(span, diffDays(today, start)));
  const actual = days.slice(0, nowIdx + 1).map((d) => tasks.filter((t) => t.status === 'done' && (t.doneAt || t.due) <= d).length / total);
  const x = (i: number) => L + (i / span) * (W - L - R);
  const y = (v: number) => T + (1 - v) * (H - T - B);
  const path = (vs: number[]) => vs.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const h = useHover(W, span + 1, L, R);
  const gap = planned[nowIdx] - actual[nowIdx];

  return (
    <div style={{ position: 'relative' }}>
      <svg ref={h.ref} viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`计划进度与实际进度对比，当前落后 ${Math.round(gap * 100)} 个百分点`} onPointerMove={h.onMove} onPointerLeave={h.onLeave} style={{ display: 'block', touchAction: 'pan-y' }}>
        {[0, 0.5, 1].map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#ececf0" strokeWidth={1} />
            <text x={W - R} y={y(v) - 3} textAnchor="end" fontSize={10} fill="#8e8e93">{v * 100}%</text>
          </g>
        ))}
        {/* 偏航区域 */}
        {gap > 0.02 && <path d={`${path(planned.slice(0, nowIdx + 1))}L${x(nowIdx)},${y(actual[nowIdx])}${actual.map((v, i) => `L${x(nowIdx - i)},${y(actual[nowIdx - i])}`).join('')}Z`} fill="#fa5151" opacity={0.08} />}
        <path d={path(planned)} fill="none" stroke="#c7c7cc" strokeWidth={2} strokeDasharray="4 4" />
        <path d={path(actual)} fill="none" stroke="#07c160" strokeWidth={2.5} strokeLinejoin="round" />
        <circle cx={x(nowIdx)} cy={y(actual[nowIdx])} r={5} fill="#07c160" stroke="#ffffff" strokeWidth={2.5} />
        <text x={L} y={H - 6} fontSize={10} fill="#8e8e93">{label(start)}</text>
        <text x={W - R} y={H - 6} fontSize={10} fill="#8e8e93" textAnchor="end">截止 {label(goal.deadline)}</text>
        {h.i !== null && <line x1={x(h.i)} x2={x(h.i)} y1={T} y2={H - B} stroke="#c7c7cc" strokeWidth={1} />}
      </svg>
      {h.i !== null && (
        <Tip x={x(h.i)} y={0} w={W} dark>
          <b>{label(days[h.i])}</b>
          <br />计划 {Math.round(planned[h.i] * 100)}%
          {h.i <= nowIdx && <><br />实际 {Math.round(actual[h.i] * 100)}%</>}
        </Tip>
      )}
    </div>
  );
}

// ---------------- 人生模拟：净资产区间扇形图 ----------------

export function FanChart({ series }: { series: SimSeries[] }) {
  const W = 340, H = 210, L = 4, R = 56, T = 12, B = 22;
  const years = series[0].p50.length - 1;
  const all = series.flatMap((s) => [...s.p10, ...s.p90]);
  const lo = Math.min(0, ...all), hi = Math.max(...all);
  const x = (i: number) => L + (i / years) * (W - L - R);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const line = (vs: number[]) => vs.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const band = (a: number[], b: number[]) => line(a) + b.map((v, i) => `L${x(b.length - 1 - i)},${y(b[b.length - 1 - i])}`).join('') + 'Z';
  const ticks = niceTicks(lo, hi);
  const h = useHover(W, years + 1, L, R);
  // 末端标签避免重叠
  const ends = series.map((s, k) => ({ k, y: y(s.p50[years]) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 13) ends[i].y = ends[i - 1].y + 13;

  return (
    <div>
      <div className="row wrap" style={{ gap: 12, fontSize: 12, marginBottom: 6 }}>
        {series.map((s, k) => (
          <span key={s.name} className="row" style={{ gap: 5 }}>
            <i style={{ width: 12, height: 3, borderRadius: 2, background: SERIES[k] }} />
            {s.name}
          </span>
        ))}
        <span className="faint">实线为中位数，阴影为 10%–90% 区间</span>
      </div>
      <div style={{ position: 'relative' }}>
        <svg ref={h.ref} viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="不同选择的净资产可能区间" onPointerMove={h.onMove} onPointerLeave={h.onLeave} style={{ display: 'block', touchAction: 'pan-y' }}>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={v === 0 ? '#8e8e93' : '#ececf0'} strokeWidth={1} />
              <text x={L} y={y(v) - 3} fontSize={10} fill="#8e8e93">{v} 万</text>
            </g>
          ))}
          {series.map((s, k) => <path key={'b' + k} d={band(s.p90, s.p10)} fill={SERIES[k]} opacity={0.13} />)}
          {series.map((s, k) => <path key={'l' + k} d={line(s.p50)} fill="none" stroke={SERIES[k]} strokeWidth={2} strokeLinejoin="round" />)}
          {ends.map(({ k, y: ly }) => (
            <text key={'e' + k} x={W - R + 6} y={ly + 4} fontSize={11} fill="#000000">{series[k].p50[years]} 万</text>
          ))}
          {Array.from({ length: years + 1 }, (_, i) => i).filter((i) => years <= 10 || i % 2 === 0).map((i) => (
            <text key={i} x={x(i)} y={H - 6} fontSize={10} fill="#8e8e93" textAnchor="middle">{i === 0 ? '现在' : `${i}年`}</text>
          ))}
          {h.i !== null && (
            <>
              <line x1={x(h.i)} x2={x(h.i)} y1={T} y2={H - B} stroke="#8e8e93" strokeWidth={1} />
              {series.map((s, k) => <circle key={k} cx={x(h.i!)} cy={y(s.p50[h.i!])} r={4} fill={SERIES[k]} stroke="#ffffff" strokeWidth={2} />)}
            </>
          )}
        </svg>
        {h.i !== null && (
          <Tip x={x(h.i)} y={4} w={W}>
            <b>{h.i === 0 ? '现在' : `第 ${h.i} 年`}</b>
            {series.map((s, k) => (
              <div key={k}>
                <span style={{ color: SERIES[k] }}>●</span> {s.name}：{s.p50[h.i!]} 万
                <br />
                <span style={{ opacity: 0.7 }}>　区间 {s.p10[h.i!]}–{s.p90[h.i!]}</span>
              </div>
            ))}
          </Tip>
        )}
      </div>
    </div>
  );
}

function niceTicks(lo: number, hi: number) {
  const span = hi - lo || 1;
  const raw = span / 4;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => span / s <= 5) || mag * 10;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(Math.round(v));
  return out;
}

// ---------------- 通用趋势线 ----------------

export interface TrendSeries {
  name: string;
  values: (number | null)[];
}

export function TrendChart({ labels, series, min, max, height = 130, unit = '' }: { labels: string[]; series: TrendSeries[]; min: number; max: number; height?: number; unit?: string }) {
  const W = 340, H = height, L = 22, R = 6, T = 8, B = 20;
  const n = labels.length;
  const x = (i: number) => L + (n === 1 ? 0.5 : i / (n - 1)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - min) / (max - min)) * (H - T - B);
  const h = useHover(W, n, L, R);
  const segs = (vs: (number | null)[]) => {
    let d = '';
    let pen = false;
    vs.forEach((v, i) => {
      if (v === null) return (pen = false);
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  return (
    <div>
      {series.length > 1 && (
        <div className="row wrap" style={{ gap: 12, fontSize: 12, marginBottom: 4 }}>
          {series.map((s, k) => (
            <span key={s.name} className="row" style={{ gap: 5 }}>
              <i style={{ width: 12, height: 3, borderRadius: 2, background: SERIES[k] }} />
              {s.name}
            </span>
          ))}
        </div>
      )}
      <div style={{ position: 'relative' }}>
        <svg ref={h.ref} viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={series.map((s) => s.name).join('、') + '趋势'} onPointerMove={h.onMove} onPointerLeave={h.onLeave} style={{ display: 'block', touchAction: 'pan-y' }}>
          {[min, (min + max) / 2, max].map((v) => (
            <g key={v}>
              <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#ececf0" strokeWidth={1} />
              <text x={0} y={y(v) + 3} fontSize={10} fill="#8e8e93">{Math.round(v)}</text>
            </g>
          ))}
          {series.map((s, k) => <path key={k} d={segs(s.values)} fill="none" stroke={SERIES[k]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
          {series.map((s, k) =>
            s.values.map((v, i) => (v === null || n > 16 ? null : <circle key={`${k}-${i}`} cx={x(i)} cy={y(v)} r={4} fill={SERIES[k]} stroke="#ffffff" strokeWidth={2} />)),
          )}
          <text x={L} y={H - 5} fontSize={10} fill="#8e8e93">{labels[0]}</text>
          {n > 1 && <text x={W - R} y={H - 5} fontSize={10} fill="#8e8e93" textAnchor="end">{labels[n - 1]}</text>}
          {h.i !== null && <line x1={x(h.i)} x2={x(h.i)} y1={T} y2={H - B} stroke="#8e8e93" strokeWidth={1} />}
        </svg>
        {h.i !== null && (
          <Tip x={x(h.i)} y={0} w={W}>
            <b>{labels[h.i]}</b>
            {series.map((s, k) => (
              <div key={k}>
                <span style={{ color: SERIES[k] }}>●</span> {s.name}：{s.values[h.i!] ?? '无记录'}{s.values[h.i!] !== null ? unit : ''}
              </div>
            ))}
          </Tip>
        )}
      </div>
    </div>
  );
}

export function Ring({ value, size = 64, label: text }: { value: number; size?: number; label?: string }) {
  const r = size / 2 - 5;
  const c = 2 * Math.PI * r;
  const color = value >= 70 ? '#07c160' : value >= 50 ? '#d97c00' : '#fa5151';
  return (
    <svg width={size} height={size} role="img" aria-label={`${text || ''} ${value} 分`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#ececf0" strokeWidth={6} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={6} strokeLinecap="round" strokeDasharray={`${(c * value) / 100} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      <text x="50%" y="54%" textAnchor="middle" dominantBaseline="middle" fontSize={size / 3.6} fontWeight={700} fill="#000000">{value}</text>
    </svg>
  );
}
