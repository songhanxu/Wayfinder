import { useState } from 'react';
import { Download, Pencil, Plus, Trash2, RotateCcw, Cpu, Telescope, ChevronRight, BookOpen } from 'lucide-react';
import type { Nav } from '../App';
import type { MemoryCategory, Profile as P } from '../lib/types';
import { AccountActions } from '../components/Account';
import { api, useStore } from '../lib/api';
import { addDays, label, weekStart } from '../lib/date';
import { TrendChart } from '../components/charts';
import { AsyncButton, Sheet, Toggle } from '../components/ui';

const CAT: Record<MemoryCategory, string> = { fact: '事实', preference: '偏好', pattern: '规律', concern: '困扰' };
const SRC = { user: '你填写的', journal: '来自日记', agent: '路书发现' };

export default function Profile({ nav }: { nav: Nav }) {
  const { account, state, llm, today, demo, act } = useStore();
  const s = state!;
  const p = s.profile;
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);

  const setPerm = (k: keyof P['permissions'], v: boolean) => act('/profile', { method: 'PUT', body: { permissions: { ...p.permissions, [k]: v } } });

  // 成长轨迹：按周统计任务完成率、平均心情
  const weeks = Array.from({ length: 8 }, (_, i) => addDays(weekStart(today), (i - 7) * 7));
  const tasks = s.goals.flatMap((g) => g.tasks);
  const weekly = weeks.map((ws) => {
    const we = addDays(ws, 6);
    const due = tasks.filter((t) => t.due >= ws && t.due <= we && t.due <= today);
    const js = s.journals.filter((j) => j.date >= ws && j.date <= we);
    return {
      rate: due.length ? Math.round((due.filter((t) => t.status === 'done').length / due.length) * 100) : null,
      mood: js.length ? Math.round((js.reduce((n, j) => n + j.mood, 0) / js.length) * 20) : null,
    };
  });
  const hasTrajectory = weekly.some((w) => w.rate !== null || w.mood !== null);

  return (
    <main className="page">
      <div className="row" style={{ marginTop: 8 }}>
        <div className="avatar" style={{ width: 52, height: 52, fontSize: 22 }}>{(p.name || '我').slice(0, 1)}</div>
        <div className="grow">
          <h1 className="page-title" style={{ margin: 0 }}>{p.name || '我的画像'}</h1>
          <div className="faint">{[p.age && `${p.age} 岁`, p.occupation, p.yearsExp && `工作 ${p.yearsExp} 年`].filter(Boolean).join(' · ')}</div>
        </div>
        <button className="btn small ghost" onClick={() => setEditing(true)}><Pencil size={14} />编辑</button>
      </div>

      <AccountActions />
      <p className="muted">我对你的了解都在这里。你可以决定哪些信息允许 AI 使用，也可以随时修改或删除。</p>

      <button className="card tool" style={{ marginTop: 4 }} onClick={() => nav.go('records')}>
        <span className="ico"><BookOpen size={20} /></span>
        <span className="grow"><h3>记录</h3><p>复盘时间线，以及哪些生活因素在影响你的目标</p></span>
        <ChevronRight size={18} color="var(--ink-3)" />
      </button>
      <button className="card tool" onClick={() => nav.go('explore')}>
        <span className="ico" style={{ background: 'var(--sky-soft)', color: 'var(--sky)' }}><Telescope size={20} /></span>
        <span className="grow"><h3>探索</h3><p>人生模拟器、情境对话训练等实验工具</p></span>
        <ChevronRight size={18} color="var(--ink-3)" />
      </button>

      {hasTrajectory && (
        <>
          <h2 className="section">成长轨迹<small>近 8 周</small></h2>
          <div className="card">
            <TrendChart
              labels={weeks.map((w) => `${label(w)}那周`)}
              min={0}
              max={100}
              series={[
                { name: '计划完成率 %', values: weekly.map((w) => w.rate) },
                { name: '心情指数', values: weekly.map((w) => w.mood) },
              ]}
            />
            <p className="faint" style={{ margin: '6px 0 0' }}>心情指数 = 当周平均心情 × 20。两条线一起看，能发现状态和执行力之间的关系。</p>
          </div>
        </>
      )}

      <h2 className="section">基本情况</h2>
      <div className="card">
        <div className="metric-grid">
          <div className="metric"><span>每周可投入</span><b className="num">{p.weeklyHours} 小时</b></div>
          <div className="metric"><span>学历</span><b>{p.education || '未填写'}</b></div>
          <div className="metric"><span>年收入</span><b className="num">{p.annualIncome != null ? `${p.annualIncome} 万` : '未填写'}</b></div>
          <div className="metric"><span>资产</span><b className="num">{p.assets != null ? `${p.assets} 万` : '未填写'}</b></div>
        </div>
        {p.skills.length > 0 && <div className="row wrap" style={{ gap: 4, marginTop: 10 }}>{p.skills.map((x) => <span key={x} className="chip">{x}</span>)}</div>}
        {p.priorities.length > 0 && <p className="faint" style={{ margin: '8px 0 0' }}>看重：{p.priorities.join('、')}</p>}
      </div>

      <h2 className="section">AI 可以使用哪些信息</h2>
      <div className="card" style={{ padding: '4px 16px' }}>
        {([
          ['useJournal', '读取生活记录', '用于发现规律、诊断计划落后的原因'],
          ['useFinance', '使用财务数据', '用于人生模拟和目标可行性分析'],
          ['proactive', '主动提醒', '每天最多 2 条，22:00 至次日 8:00 静默，忽略后 7 天内不再提醒同一问题'],
        ] as [keyof P['permissions'], string, string][]).map(([k, t, d]) => (
          <div key={k} className="mem">
            <div className="grow"><div>{t}</div><div className="faint">{d}</div></div>
            <Toggle checked={p.permissions[k]} onChange={(v) => setPerm(k, v)} label={t} />
          </div>
        ))}
      </div>

      <h2 className="section">
        长期记忆<small>{s.memory.filter((m) => m.aiUsable).length}/{s.memory.length} 条允许 AI 使用</small>
      </h2>
      <div className="card" style={{ padding: '4px 16px' }}>
        {s.memory.length === 0 && <p className="faint">还没有记忆。整理日记时，你可以选择让我记住一些事。</p>}
        {s.memory.map((m) => (
          <div key={m.id} className={`mem ${m.aiUsable ? '' : 'off'}`}>
            <div className="grow">
              <div>{m.content}</div>
              <div className="faint">{CAT[m.category]} · {SRC[m.source]} · {label(m.createdAt.slice(0, 10))}</div>
            </div>
            <Toggle checked={m.aiUsable} onChange={(v) => act(`/memory/${m.id}`, { method: 'PATCH', body: { aiUsable: v } })} label={`允许 AI 使用：${m.content}`} />
            <button className="link" style={{ color: 'var(--ink-3)' }} aria-label={`删除记忆：${m.content}`} onClick={() => act(`/memory/${m.id}`, { method: 'DELETE' })}><Trash2 size={15} /></button>
          </div>
        ))}
      </div>
      <button className="btn ghost small" style={{ marginTop: 10 }} onClick={() => setAdding(true)}><Plus size={14} />告诉我一件事</button>

      <h2 className="section">数据与模型</h2>
      <div className="card stack">
        <div className="row">
          <Cpu size={18} color="var(--moss)" />
          <div className="grow">
            <div>{llm.enabled ? `大模型：${llm.model}` : '规则分析'}</div>
            <div className="faint">{llm.enabled ? '对话、拆解和分析由大模型完成，规则引擎兜底' : '使用路书服务端规则分析'}</div>
          </div>
        </div>
        <div className="row wrap">
          {account?.aiAvailable && <div className="stack">
            <p className="muted">开启后，将按需向 {account.aiProvider} 发送对话、目标、画像、习惯及获准的记忆、复盘和财务信息。{account.aiUnlimited || account.role === 'admin' ? '管理员账号不限模型调用次数。' : `今日剩余 ${account.aiRemaining ?? 0} 次模型调用。`}</p>
            <AsyncButton className="btn small ghost" onClick={() => act('/account/ai', {body: {
              enabled: !account.aiConsent, provider: account.aiProvider, version: account.privacyVersion,
            }})}>{account.aiConsent ? '关闭云端 AI' : '同意并开启云端 AI'}</AsyncButton>
          </div>}
          <AsyncButton className="btn small ghost" onClick={async () => {
            const data = await api('/export');
            const link = document.createElement('a');
            link.download = `lushu-${today}.json`;
            link.href = URL.createObjectURL(new Blob([JSON.stringify(data)], {type:'application/json'}));
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 1000);
          }}><Download size={14} />导出全部数据</AsyncButton>
          {demo ? (
            <AsyncButton className="btn small ghost" onClick={() => act('/demo/exit', { method: 'POST' })}>
              <RotateCcw size={14} />退出示例
            </AsyncButton>
          ) : (
            <AsyncButton className="btn small ghost" onClick={() => act('/demo', { method: 'POST' })}>
              <RotateCcw size={14} />查看示例数据
            </AsyncButton>
          )}
          {demo ? (
            <AsyncButton className="btn small ghost" onClick={() => act('/demo', { method: 'POST' })}>重置示例</AsyncButton>
          ) : (
            <AsyncButton className="btn small danger" onClick={async () => { if (confirm('清空所有数据？目标、日记、记忆都会被删除，无法恢复。')) await act('/reset', { method: 'POST' }); }}>
              <Trash2 size={14} />清空所有数据
            </AsyncButton>
          )}
        </div>
      </div>

      {editing && <EditProfile profile={p} onClose={() => setEditing(false)} />}
      {adding && <AddMemory onClose={() => setAdding(false)} />}
    </main>
  );
}

function EditProfile({ profile, onClose }: { profile: P; onClose: () => void }) {
  const { act } = useStore();
  const [f, setF] = useState({ ...profile, skillsText: profile.skills.join('，'), prioritiesText: profile.priorities.join('，') });
  const txt = (k: 'name' | 'occupation' | 'education' | 'skillsText' | 'prioritiesText') => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const num = (k: 'age' | 'yearsExp' | 'weeklyHours') => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: Number(e.target.value) });
  // 财务字段可以留空，留空表示不提供
  const money = (k: 'annualIncome' | 'assets' | 'monthlyExpense') => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value === '' ? null : Number(e.target.value) });
  const split = (s: string) => s.split(/[,，、\s]+/).filter(Boolean);
  return (
    <Sheet title="编辑画像" onClose={onClose}>
      <div className="grid2">
        <label className="field"><span>称呼</span><input className="input" value={f.name} onChange={txt('name')} /></label>
        <label className="field"><span>年龄</span><input className="input" type="number" value={f.age} onChange={num('age')} /></label>
        <label className="field"><span>职业</span><input className="input" value={f.occupation} onChange={txt('occupation')} /></label>
        <label className="field"><span>工作年限</span><input className="input" type="number" value={f.yearsExp} onChange={num('yearsExp')} /></label>
        <label className="field"><span>学历</span><input className="input" value={f.education} onChange={txt('education')} /></label>
        <label className="field"><span>每周可投入（小时）</span><input className="input" type="number" value={f.weeklyHours} onChange={num('weeklyHours')} /></label>
        <label className="field"><span>年收入（万，可不填）</span><input className="input" type="number" value={f.annualIncome ?? ''} onChange={money('annualIncome')} /></label>
        <label className="field"><span>资产（万，可不填）</span><input className="input" type="number" value={f.assets ?? ''} onChange={money('assets')} /></label>
        <label className="field"><span>每月开销（万，可不填）</span><input className="input" type="number" step={0.1} value={f.monthlyExpense ?? ''} onChange={money('monthlyExpense')} /></label>
        <label className="field">
          <span>风险偏好</span>
          <select className="input" value={f.riskPreference} onChange={(e) => setF({ ...f, riskPreference: e.target.value as P['riskPreference'] })}>
            <option value="low">稳健</option><option value="medium">平衡</option><option value="high">进取</option>
          </select>
        </label>
      </div>
      <label className="field"><span>技能（逗号分隔）</span><input className="input" value={f.skillsText} onChange={txt('skillsText')} /></label>
      <label className="field"><span>你最看重什么（逗号分隔）</span><input className="input" value={f.prioritiesText} onChange={txt('prioritiesText')} placeholder="例如：职业成长，身体健康，陪伴家人" /></label>
      <AsyncButton
        className="btn block"
        onClick={async () => {
          const { skillsText, prioritiesText, ...rest } = f;
          await act('/profile', { method: 'PUT', body: { ...rest, skills: split(skillsText), priorities: split(prioritiesText) } });
          onClose();
        }}
      >
        保存
      </AsyncButton>
    </Sheet>
  );
}

function AddMemory({ onClose }: { onClose: () => void }) {
  const { act } = useStore();
  const [content, setContent] = useState('');
  const [category, setCategory] = useState<MemoryCategory>('fact');
  return (
    <Sheet title="告诉我一件事" onClose={onClose}>
      <label className="field"><span>内容</span><textarea className="textarea" value={content} onChange={(e) => setContent(e.target.value)} placeholder="例如：我每周三晚上要陪家人，不要安排任务" /></label>
      <div className="field">
        <span>类型</span>
        <div className="row wrap" style={{ gap: 6 }}>
          {(Object.keys(CAT) as MemoryCategory[]).map((c) => (
            <button key={c} className={`chip ${category === c ? 'moss' : ''}`} style={{ border: 0, padding: '5px 12px' }} aria-pressed={category === c} onClick={() => setCategory(c)}>{CAT[c]}</button>
          ))}
        </div>
      </div>
      <AsyncButton className="btn block" disabled={!content.trim()} onClick={async () => { await act('/memory', { body: { content, category } }); onClose(); }}>记住</AsyncButton>
    </Sheet>
  );
}
