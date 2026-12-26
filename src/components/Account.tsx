import { useEffect, useState } from 'react';
import { api, switchSession, useStore } from '../lib/api';
import { AsyncButton, Sheet } from './ui';

export function AccountActions() {
  const {account} = useStore();
  const [open, show] = useState(false);
  const [username,setUsername] = useState('');
  const [password,setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (wait === 0) return;
    const timer = window.setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);
  if (account?.loggedIn) return <div className="row wrap">
    <span className="grow">{account.identities.find(i => i.provider === 'phone')?.identifier ?? account.identities[0]?.identifier}</span>
    <AsyncButton className="btn small ghost" onClick={async () => {
      await api('/auth/logout', {method:'POST'}); switchSession();
    }}>退出登录</AsyncButton>
    <AsyncButton className="btn small danger" onClick={async () => {
      if (!confirm('注销并删除此账号及所有记录？此操作无法撤销。')) return;
      await api('/account', {method:'DELETE'}); switchSession();
    }}>注销账号</AsyncButton>
  </div>;
  return <>
    <button className="btn ghost" onClick={() => show(true)}>登录或注册</button>
    {open && <Sheet title="登录或注册" onClose={() => {setPassword(""); show(false)}}>
      <div className="stack">
        <p className="muted">注册保留访客记录。登录已有账号会切换数据，访客记录不会自动合并。</p>
        <label className="field">账号<input className="input" autoComplete="username" value={username} onChange={e=>setUsername(e.target.value)} placeholder="字母开头，4–24 位字母、数字或下划线" /></label>
        <label className="field">密码<input className="input" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="注册至少 8 位" /></label>
        <div className="row">{(['login','register'] as const).map(action=>
          <AsyncButton key={action} className={action==='login'?'btn':'btn ghost'} disabled={!username.trim() || !password}
            onClick={async()=>{
              const r=await api<{token:string}>('/auth/password/'+action,{body:{username,password}});
              setPassword('');
              switchSession(r.token);
            }}>{action==='login'?'登录':'注册并保留记录'}</AsyncButton>)}</div>
        {account?.smsAvailable && <>
        <p className="muted">新手机号将保留本机访客记录。登录已有账号后，会切换到该账号的数据。</p>
        <label className="field">手机号<input className="input" autoComplete="tel" inputMode="tel" value={phone}
          onChange={e => setPhone(e.target.value.replace(/\D/g,'').slice(0,11))}/></label>
        <div className="row">
          <input aria-label="验证码" className="input" placeholder="6 位验证码" autoComplete="one-time-code" inputMode="numeric"
            value={code} onChange={e => setCode(e.target.value.replace(/\D/g,'').slice(0,6))}/>
          <AsyncButton className="btn small ghost" disabled={wait > 0 || phone.length !== 11} onClick={async () => {
            const r = await api<{devCode?: string}>('/auth/sms/send', {body:{phone}});
            setWait(60); setCode(r.devCode || '');
          }}>{wait ? wait + ' 秒' : '获取验证码'}</AsyncButton>
        </div>
        <AsyncButton disabled={phone.length !== 11 || code.length !== 6} onClick={async () => {
          const r = await api<{token:string}>('/auth/sms/login', {body:{phone,code}});
          switchSession(r.token);
        }}>短信登录</AsyncButton></>}
      </div>
    </Sheet>}
  </>;
}
