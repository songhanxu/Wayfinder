import { useState } from 'react';
import { Compass, ArrowRight } from 'lucide-react';
import { useStore } from '../lib/api';
import { AccountActions } from '../components/Account';
import { AsyncButton } from '../components/ui';

export default function Welcome() {
  const { act } = useStore();
  const [step, setStep] = useState<'intro' | 'form'>('intro');
  const [f, setF] = useState({ name: '', age: 28, occupation: '', yearsExp: 3, weeklyHours: 6, skills: '' });

  if (step === 'intro') {
    return (
      <div className="welcome">
        <Compass size={36} color="var(--moss)" />
        <p className="faint" style={{ margin: '14px 0 0' }}>路书</p>
        <h1 style={{ marginTop: 4 }}>
          把目标
          <br />
          走到终点。
        </h1>
        <p className="muted">设定一个有截止日的目标，比如考一场试、跑一场比赛、完成一个作品、存一笔钱。路书会把它拆成每周做得到的计划，每天陪你说两句、对一次账；工作或生活打乱节奏时，帮你找出原因，重排一个还能完成的计划。</p>
        <div className="loop">
          <span>定下目标和截止日</span>→<span>排出每周计划</span>→<span>每天说两句</span>→<span>被打乱时找原因</span>→<span>重排还能完成的计划</span>
        </div>
        <div className="stack">
          <button className="btn block" onClick={() => setStep('form')}>
            从我自己开始 <ArrowRight size={16} />
          </button>
          <AsyncButton className="btn ghost block" busyText="正在载入…" onClick={() => act('/demo', { method: 'POST' })}>
            先看看示例（一位边上班边备考雅思的产品经理）
          </AsyncButton>
        </div>
        <AccountActions />
        <p className="faint" style={{ marginTop: 20 }}>访客记录保存在路书服务器。请在清除浏览器数据前绑定手机号。</p>
      </div>
    );
  }

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.type === 'number' ? Number(e.target.value) : e.target.value });
  return (
    <div className="welcome">
      <h1 style={{ fontSize: 26 }}>先简单认识一下你</h1>
      <p className="muted">这些信息用来判断计划排不排得下。收入等财务信息不需要填。之后都能修改。</p>
      <label className="field"><span>怎么称呼你</span><input className="input" value={f.name} onChange={set('name')} placeholder="例如：小林" /></label>
      <div className="grid2">
        <label className="field"><span>年龄</span><input className="input" type="number" value={f.age} onChange={set('age')} /></label>
        <label className="field"><span>工作年限</span><input className="input" type="number" value={f.yearsExp} onChange={set('yearsExp')} /></label>
      </div>
      <label className="field"><span>职业</span><input className="input" value={f.occupation} onChange={set('occupation')} placeholder="例如：产品经理" /></label>
      <label className="field"><span>擅长的技能（用逗号分隔）</span><input className="input" value={f.skills} onChange={set('skills')} placeholder="例如：数据分析，写作" /></label>
      <label className="field"><span>下班后每周大概能挤出几个小时（不用乐观，按忙的时候算）</span><input className="input" type="number" value={f.weeklyHours} onChange={set('weeklyHours')} /></label>
      <AsyncButton
        className="btn block"
        disabled={!f.name.trim()}
        onClick={() => act('/profile', { method: 'PUT', body: { ...f, skills: f.skills.split(/[,，、\s]+/).filter(Boolean) } })}
      >
        开始
      </AsyncButton>
    </div>
  );
}
