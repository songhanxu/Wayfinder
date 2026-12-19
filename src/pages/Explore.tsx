import { useState } from 'react';
import { ArrowLeft, Briefcase, GraduationCap, Home, MessageSquare, Send, Sparkles, TrendingUp, Plus, X } from 'lucide-react';
import type { CareerOption, CareerSimInput, ChatMessage, CoachSession, HousingSimInput, SimInput, SimResult } from '../lib/types';
import { SCENARIOS, type Scenario } from '../lib/scenarios';
import { api, useStore } from '../lib/api';
import { label } from '../lib/date';
import type { Nav } from '../App';
import { FanChart, SERIES, TrendChart } from '../components/charts';
import { AsyncButton } from '../components/ui';

type Tool = null | 'career' | 'study' | 'housing' | 'coach';

/** “我的 → 探索”里的实验工具 */
export default function Explore({ nav }: { nav: Nav }) {
  const [tool, setTool] = useState<Tool>(null);
  if (tool === 'career' || tool === 'study' || tool === 'housing') return <Simulator kind={tool} onBack={() => setTool(null)} />;
  if (tool === 'coach') return <Coach onBack={() => setTool(null)} />;

  const tools: { id: Tool; icon: React.ReactNode; title: string; desc: string }[] = [
    { id: 'career', icon: <Briefcase size={20} />, title: '稳定岗位还是新业务', desc: '比较不同职业路径未来 5 年的收入、净资产、工作强度与风险区间' },
    { id: 'study', icon: <GraduationCap size={20} />, title: '读研还是工作', desc: '把学费和少工作的几年算进去，比较长期回报' },
    { id: 'housing', icon: <Home size={20} />, title: '买房还是租房', desc: '结合房价、利率、租金和投资收益，看看 10 年后的差别' },
  ];
  return (
    <main className="page">
      <button className="link row" style={{ gap: 4, textDecoration: 'none', color: 'var(--ink-2)', marginTop: 8 }} onClick={() => nav.go('profile')}><ArrowLeft size={16} />我的</button>
      <h1 className="page-title">探索</h1>
      <p className="page-sub">一些实验中的工具：在重要的决定前做推演，在安全的环境里练习难开口的对话。它们不影响你的目标和计划。</p>

      <h2 className="section">人生模拟器<small>结果是可能的范围，不是预言</small></h2>
      <div className="stack">
        {tools.map((t) => (
          <button key={t.id} className="card tool" onClick={() => setTool(t.id)}>
            <span className="ico">{t.icon}</span>
            <span><h3>{t.title}</h3><p>{t.desc}</p></span>
          </button>
        ))}
      </div>

      <h2 className="section">成长教练<small>练习、评分、再练习</small></h2>
      <button className="card tool" onClick={() => setTool('coach')}>
        <span className="ico" style={{ background: 'var(--sky-soft)', color: 'var(--sky)' }}><MessageSquare size={20} /></span>
        <span><h3>情境对话训练</h3><p>我来扮演领导、同事或合作方，你来回应。每次练习都会打分，看得见自己的进步。</p></span>
      </button>
    </main>
  );
}

// ---------------- 人生模拟器 ----------------

function careerPreset(kind: 'career' | 'study', assets: number, expense: number, income: number): CareerSimInput {
  if (kind === 'study') {
    return {
      kind: 'career', years: 10, assets, monthlyExpense: expense, investReturn: 4,
      options: [
        { name: '直接工作', salary: Math.max(15, income * 0.5), growth: 7, volatility: 4, hoursPerWeek: 50, riskPerYear: 4, delayYears: 0, upfrontCost: 0, growthScore: 3 },
        { name: '读研后工作', salary: Math.max(22, income * 0.7), growth: 9, volatility: 4, hoursPerWeek: 50, riskPerYear: 3, delayYears: 3, upfrontCost: 6, growthScore: 4 },
      ],
    };
  }
  return {
    kind: 'career', years: 5, assets, monthlyExpense: expense, investReturn: 4,
    options: [
      { name: '保持现在的岗位', salary: income || 40, growth: 5, volatility: 3, hoursPerWeek: 45, riskPerYear: 3, delayYears: 0, upfrontCost: 0, growthScore: 3 },
      { name: '内部转岗做新业务', salary: Math.round((income || 40) * 1.15), growth: 9, volatility: 6, hoursPerWeek: 52, riskPerYear: 5, delayYears: 0, upfrontCost: 0, growthScore: 4 },
    ],
  };
}

const housingPreset = (assets: number): HousingSimInput => ({
  kind: 'housing', years: 10, assets: Math.max(assets, 150), price: 450, downPaymentPct: 30, loanRate: 3.1, loanYears: 30,
  appreciation: 1, appreciationVol: 5, rent: 0.6, rentGrowth: 2, investReturn: 4, monthlyIncome: 2,
});

const OPTION_FIELDS: { k: keyof CareerOption; label: string; step?: number }[] = [
  { k: 'salary', label: '起始年薪（万）' },
  { k: 'growth', label: '年均涨薪 %' },
  { k: 'hoursPerWeek', label: '每周工作小时' },
  { k: 'riskPerYear', label: '每年岗位变动概率 %' },
  { k: 'delayYears', label: '晚几年开始工作' },
  { k: 'upfrontCost', label: '一次性花费（万）' },
  { k: 'growthScore', label: '成长性 1-5' },
];

function Simulator({ kind, onBack }: { kind: 'career' | 'study' | 'housing'; onBack: () => void }) {
  const { state } = useStore();
  const p = state!.profile;
  // 只在用户填写过且允许使用财务数据时带入，否则用示例数字
  const fin = (v: number | null, d: number) => (p.permissions.useFinance && v != null ? v : d);
  const usedOwn = p.permissions.useFinance && p.assets != null;
  const [input, setInput] = useState<SimInput>(() => (kind === 'housing' ? housingPreset(fin(p.assets, 150)) : careerPreset(kind, fin(p.assets, 30), fin(p.monthlyExpense, 1), fin(p.annualIncome, 40))));
  const [result, setResult] = useState<SimResult | null>(null);
  const title = { career: '稳定岗位还是新业务', study: '读研还是工作', housing: '买房还是租房' }[kind];

  const num = (v: string) => (v === '' ? 0 : Number(v));
  const setTop = <K extends string>(k: K, v: number) => setInput({ ...input, [k]: v } as SimInput);

  return (
    <main className="page">
      <button className="link row" style={{ gap: 4, textDecoration: 'none', color: 'var(--ink-2)', marginTop: 8 }} onClick={onBack}><ArrowLeft size={16} />探索</button>
      <h1 className="page-title">{title}</h1>
      <p className="page-sub">{usedOwn ? '已用你画像里的资产与开销作为起点。' : '你没有填写或没有授权财务信息，以下使用示例数字。'}每个数字都是假设，可以改成你自己的判断。</p>

      {input.kind === 'career' ? (
        <>
          <div className="grid2">
            <label className="field"><span>模拟年数</span><input className="input" type="number" value={input.years} onChange={(e) => setTop('years', num(e.target.value))} /></label>
            <label className="field"><span>现有资产（万）</span><input className="input" type="number" value={input.assets} onChange={(e) => setTop('assets', num(e.target.value))} /></label>
            <label className="field"><span>每月生活成本（万）</span><input className="input" type="number" step={0.1} value={input.monthlyExpense} onChange={(e) => setTop('monthlyExpense', num(e.target.value))} /></label>
            <label className="field"><span>投资年化收益 %</span><input className="input" type="number" step={0.5} value={input.investReturn} onChange={(e) => setTop('investReturn', num(e.target.value))} /></label>
          </div>
          {input.options.map((o, i) => (
            <div key={i} className="card" style={{ borderTop: `3px solid ${SERIES[i]}` }}>
              <div className="row">
                <input className="input grow" style={{ fontWeight: 600 }} value={o.name} aria-label="选项名称" onChange={(e) => setInput({ ...input, options: input.options.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                {input.options.length > 1 && (
                  <button className="link" aria-label={`删除选项 ${o.name}`} style={{ color: 'var(--ink-3)' }} onClick={() => setInput({ ...input, options: input.options.filter((_, j) => j !== i) })}><X size={16} /></button>
                )}
              </div>
              <div className="grid2" style={{ marginTop: 10 }}>
                {OPTION_FIELDS.map((f) => (
                  <label key={f.k} className="field">
                    <span>{f.label}</span>
                    <input className="input" type="number" value={o[f.k] as number} onChange={(e) => setInput({ ...input, options: input.options.map((x, j) => (j === i ? { ...x, [f.k]: num(e.target.value) } : x)) })} />
                  </label>
                ))}
              </div>
            </div>
          ))}
          {input.options.length < 4 && (
            <button className="btn ghost small" style={{ marginTop: 10 }} onClick={() => setInput({ ...input, options: [...input.options, { ...input.options[input.options.length - 1], name: `方案 ${String.fromCharCode(65 + input.options.length)}` }] })}>
              <Plus size={14} />再加一个选项
            </button>
          )}
        </>
      ) : (
        <div className="grid2">
          {([
            ['price', '房价（万）'], ['downPaymentPct', '首付比例 %'], ['loanRate', '贷款利率 %'], ['loanYears', '贷款年限'],
            ['appreciation', '房价年涨幅 %'], ['appreciationVol', '房价波动 %'], ['rent', '同等房子月租（万）'], ['rentGrowth', '租金年涨幅 %'],
            ['assets', '现有资产（万）'], ['monthlyIncome', '每月结余（万，扣除日常开销）'], ['investReturn', '投资年化收益 %'], ['years', '模拟年数'],
          ] as [keyof HousingSimInput, string][]).map(([k, l]) => (
            <label key={k} className="field"><span>{l}</span><input className="input" type="number" step="any" value={input[k] as number} onChange={(e) => setTop(k, num(e.target.value))} /></label>
          ))}
        </div>
      )}

      <div style={{ marginTop: 14 }}>
        <AsyncButton className="btn block" busyText="正在模拟 800 种可能…" onClick={async () => setResult(await api<SimResult>('/simulate', { body: input }))}>
          <TrendingUp size={15} />{result ? '用新的假设重新模拟' : '开始模拟'}
        </AsyncButton>
      </div>

      {result && <SimResultView result={result} />}
    </main>
  );
}

function SimResultView({ result }: { result: SimResult }) {
  return (
    <>
      <h2 className="section">净资产的可能走势</h2>
      <div className="card"><FanChart series={result.series} /></div>

      <div className="stack" style={{ marginTop: 10 }}>
        {result.series.map((s, k) => (
          <div key={s.name} className="card" style={{ borderTop: `3px solid ${SERIES[k]}` }}>
            <b>{s.name}</b>
            <div className="metric-grid" style={{ marginTop: 8 }}>
              {s.metrics.map((m) => <div key={m.label} className="metric"><span>{m.label}</span><b>{m.value}</b></div>)}
            </div>
          </div>
        ))}
      </div>

      {result.dimensions && (
        <>
          <h2 className="section">多维度对比</h2>
          <div className="card" style={{ overflowX: 'auto' }}>
            <table className="dim-table">
              <thead>
                <tr><th scope="col">维度</th>{result.series.map((s, k) => <th key={s.name} scope="col" style={{ width: 'auto' }}><span style={{ color: SERIES[k] }}>●</span> {s.name}</th>)}</tr>
              </thead>
              <tbody>
                {result.dimensions.map((d) => (
                  <tr key={d.label}>
                    <th scope="row">{d.label}</th>
                    {d.values.map((v, i) => (
                      <td key={i}>
                        {v.text}
                        <div className="pips" aria-label={`${v.score} / 5`}>{[1, 2, 3, 4, 5].map((n) => <i key={n} className={n <= v.score ? 'on' : ''} />)}</div>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="faint" style={{ margin: '8px 0 0' }}>格数越多越有利（例如工作强度格数多表示更轻松）。</p>
          </div>
        </>
      )}

      <h2 className="section">怎么看这个结果</h2>
      <div className="adjust">
        <div className="ai-tag"><Sparkles size={12} /> 决策参考</div>
        <ul className="dots">{result.commentary.map((c, i) => <li key={i}>{c}</li>)}</ul>
      </div>
      <details style={{ marginTop: 12 }}>
        <summary className="faint" style={{ cursor: 'pointer' }}>模型假设</summary>
        <ul className="dots faint">{result.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul>
      </details>
    </>
  );
}

// ---------------- 成长教练 ----------------

const SCORE_LABELS: [keyof CoachSession['evaluation']['scores'], string][] = [['structure', '条理'], ['completeness', '完整'], ['specificity', '具体'], ['empathy', '得体']];

function Coach({ onBack }: { onBack: () => void }) {
  const { state } = useStore();
  const [sc, setSc] = useState<Scenario | null>(null);
  if (sc) return <Practice scenario={sc} onBack={() => setSc(null)} />;
  const sessions = state!.coach;
  return (
    <main className="page">
      <button className="link row" style={{ gap: 4, textDecoration: 'none', color: 'var(--ink-2)', marginTop: 8 }} onClick={onBack}><ArrowLeft size={16} />探索</button>
      <h1 className="page-title">情境对话训练</h1>
      <p className="page-sub">选一个场景，我会进入角色。结束后按条理、完整、具体、得体四个维度打分，同一场景多练几次，就能看到分数的变化。</p>
      <div className="stack">
        {SCENARIOS.map((s) => {
          const hist = sessions.filter((x) => x.scenarioId === s.id);
          const last = hist[0];
          const first = hist[hist.length - 1];
          return (
            <button key={s.id} className="card scenario" onClick={() => setSc(s)}>
              <div className="row between">
                <span className="chip sky">{s.skill}</span>
                {last && <span className="faint">练过 {hist.length} 次 · 最近 <b className="num">{last.evaluation.overall}</b> 分{hist.length > 1 && last.evaluation.overall > first.evaluation.overall ? `（+${(last.evaluation.overall - first.evaluation.overall).toFixed(1)}）` : ''}</span>}
              </div>
              <h3 style={{ margin: '8px 0 2px', fontSize: 16 }}>{s.title}</h3>
              <p className="faint" style={{ margin: 0 }}>{s.brief}</p>
            </button>
          );
        })}
      </div>
    </main>
  );
}

function Practice({ scenario: s, onBack }: { scenario: Scenario; onBack: () => void }) {
  const { state, act } = useStore();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [thinking, setThinking] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<CoachSession | null>(null);
  const history = state!.coach.filter((x) => x.scenarioId === s.id && x.id !== result?.id);
  const prev = history[0];

  const send = async () => {
    const content = input.trim();
    if (!content || thinking) return;
    const next: ChatMessage[] = [...messages, { role: 'user', content }];
    setMessages(next);
    setInput('');
    setThinking(true);
    setErr(null);
    try {
      const { reply } = await api<{ reply: string }>('/coach/reply', { body: { scenarioId: s.id, messages: next } });
      setMessages([...next, { role: 'assistant', content: reply }]);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setThinking(false);
    }
  };

  const restart = () => {
    setMessages([]);
    setResult(null);
  };

  const all = [...state!.coach.filter((x) => x.scenarioId === s.id)].reverse();

  return (
    <main className="page">
      <button className="link row" style={{ gap: 4, textDecoration: 'none', color: 'var(--ink-2)', marginTop: 8 }} onClick={onBack}><ArrowLeft size={16} />全部场景</button>
      <h1 className="page-title" style={{ fontSize: 22 }}>{s.title}</h1>
      <div className="card" style={{ background: 'var(--sky-soft)', borderColor: 'transparent' }}>
        <b>情境</b>
        <p style={{ margin: '4px 0 0' }}>{s.brief}</p>
        <p className="faint" style={{ margin: '6px 0 0' }}>对方：{s.role}</p>
      </div>

      <div className="chat" style={{ marginTop: 12 }}>
        <div className="bubble assistant">{s.opening}</div>
        {messages.map((m, i) => <div key={i} className={`bubble ${m.role}`}>{m.content}</div>)}
        {thinking && <div className="bubble assistant interim">…</div>}
      </div>
      {err && <p className="error">{err}</p>}

      {!result ? (
        <>
          <div className="composer">
            <textarea
              className="textarea"
              rows={2}
              value={input}
              placeholder="你会怎么回应？"
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send();
                }
              }}
            />
            <button className="round send" aria-label="发送" disabled={!input.trim() || thinking} onClick={send}><Send size={18} /></button>
          </div>
          {messages.some((m) => m.role === 'user') && (
            <AsyncButton
              className={messages.filter((m) => m.role === 'user').length >= 2 ? 'btn marker block' : 'btn ghost block'}
              busyText="教练正在评估…"
              onClick={async () => setResult(await act<CoachSession>('/coach/evaluate', { body: { scenarioId: s.id, messages } }))}
            >
              结束练习并评分
            </AsyncButton>
          )}
        </>
      ) : (
        <Evaluation result={result} prev={prev} onRestart={restart} />
      )}

      {all.length >= 2 && (
        <>
          <h2 className="section">这个场景的进步曲线</h2>
          <div className="card">
            <TrendChart labels={all.map((x) => label(x.createdAt.slice(0, 10)))} min={0} max={10} unit=" 分" series={[{ name: '综合得分', values: all.map((x) => x.evaluation.overall) }]} />
          </div>
        </>
      )}
    </main>
  );
}

function Evaluation({ result: r, prev, onRestart }: { result: CoachSession; prev?: CoachSession; onRestart: () => void }) {
  const e = r.evaluation;
  const delta = prev ? e.overall - prev.evaluation.overall : null;
  return (
    <section className="adjust" style={{ marginTop: 14 }} aria-label="练习评分">
      <div className="row between">
        <div>
          <div className="faint">综合得分</div>
          <span className="num" style={{ fontSize: 34, fontWeight: 600 }}>{e.overall}</span>
          <span className="faint"> / 10</span>
        </div>
        {delta !== null && (
          <span className={`chip ${delta > 0 ? 'moss' : delta < 0 ? 'crimson' : ''}`}>
            比上次（{label(prev!.createdAt.slice(0, 10))}）{delta > 0 ? '+' : ''}{delta.toFixed(1)}
          </span>
        )}
      </div>
      <div className="scorebars" style={{ marginTop: 12 }}>
        {SCORE_LABELS.map(([k, l]) => {
          const before = prev?.evaluation.scores[k];
          return (
            <div key={k} className="row">
              <span>{l}</span>
              <div className="bar grow">
                <i style={{ width: `${e.scores[k] * 10}%` }} />
                {before !== undefined && <b style={{ left: `calc(${before * 10}% - 1px)` }} title={`上次 ${before} 分`} />}
              </div>
              <span className="num" style={{ width: 22, textAlign: 'right' }}>{e.scores[k]}</span>
            </div>
          );
        })}
        {prev && <span className="faint">竖线是上次的得分</span>}
      </div>
      <h4 style={{ marginTop: 14 }}>做得好的地方</h4>
      <ul className="dots">{e.strengths.map((x, i) => <li key={i}>{x}</li>)}</ul>
      <h4 style={{ marginTop: 10 }}>下次可以改进</h4>
      <ul className="dots">{e.improvements.map((x, i) => <li key={i}>{x}</li>)}</ul>
      {e.betterVersion && (
        <>
          <h4 style={{ marginTop: 10 }}>参考说法</h4>
          <p className="muted" style={{ margin: 0 }}>{e.betterVersion}</p>
        </>
      )}
      <button className="btn small" style={{ marginTop: 14 }} onClick={onRestart}>再练一次</button>
    </section>
  );
}
