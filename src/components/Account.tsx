import { useEffect, useState } from 'react';
import { api, switchSession, useStore } from '../lib/api';
import { AsyncButton, Sheet } from './ui';

export function AccountActions() {
  const {account} = useStore();
  const [open, show] = useState(false);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (wait === 0) return;
    const timer = window.setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);
  if (account?.loggedIn) return <div className="row wrap">
    <span className="grow">{account.identities.find(i => i.provider === 'phone')?.identifier}</span>
    <AsyncButton className="btn small ghost" onClick={async () => {
      await api('/auth/logout', {method:'POST'}); switchSession();
    }}>退出登录</AsyncButton>
    <AsyncButton className="btn small danger" onClick={async () => {
      if (!confirm('注销并删除此账号及所有记录？此操作无法撤销。')) return;
      await api('/account', {method:'DELETE'}); switchSession();
    }}>注销账号</AsyncButton>
  </div>;
  return <>
    <button className="btn ghost" onClick={() => show(true)}>手机号登录</button>
    {open && <Sheet title="手机号登录" onClose={() => show(false)}>
      <div className="stack">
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
        }}>登录</AsyncButton>
      </div>
    </Sheet>}
  </>;
}
