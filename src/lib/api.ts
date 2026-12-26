import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { AppState } from './types';

export interface Account {
  smsAvailable?: boolean;
  loggedIn: boolean;
  role?: 'user' | 'admin';
  privacyVersion: string;
  privacyAccepted: boolean;
  aiAvailable: boolean;
  aiConsent: boolean;
  aiProvider: string;
  aiRemaining: number | null;
  aiUnlimited?: boolean;
  identities: {provider:string; identifier:string}[];
}

const sessionKey = 'lushu.session';
let opening: Promise<void> | undefined;
async function openGuest() {
  const r = await api<{ token: string; deviceId: string }>('/auth/anonymous', {
    body: { deviceId: localStorage.getItem('lushu.device') },
  });
  localStorage.setItem('lushu.device', r.deviceId);
  localStorage.setItem(sessionKey, r.token);
}

export function switchSession(token?: string) {
  if (token) localStorage.setItem(sessionKey, token);
  else localStorage.removeItem(sessionKey);
  history.replaceState(null, '', '/app/');
  location.reload();
}

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown; progress?:(text:string)=>void } = {}): Promise<T> {
  if (path !== '/auth/anonymous' && !localStorage.getItem(sessionKey)) {
    opening ??= openGuest().finally(() => { opening = undefined; });
    await opening;
  }
  const token = localStorage.getItem(sessionKey);
  const res = await fetch('/api' + path, {
    method: init.method || (init.body ? 'POST' : 'GET'),
    headers: { ...(init.progress?{Accept:'application/x-ndjson'}:{}), ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  if (token && token !== localStorage.getItem(sessionKey)) throw new Error('账号已切换');
  if (res.status === 401 && token && !path.startsWith("/auth/password/")) switchSession();
  if (init.progress && res.body && res.headers.get('content-type')?.includes('ndjson')) {
    const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer='', partial='';
    while (true) {
      const {value,done}=await reader.read();
      if (token!==localStorage.getItem(sessionKey)) throw new Error('账号已切换');
      if (done) throw new Error('对话中断，请刷新核对执行结果');
      const rows=(buffer+value).split('\n');
      buffer=rows.pop()!;
      for (const line of rows) {
        const event=JSON.parse(line);
        if (event.type==='done') return event as T;
        if (event.type==='error') throw new Error(event.error);
        if (event.type==='status') partial='';
        init.progress(event.type==='delta' ? partial+=event.text : event.text);
      }
    }
  }
  const data = await res.json().catch(() => ({ error: '服务暂时不可用，请稍后重试' }));
  if (!res.ok) throw new Error(data.error || `请求失败（${res.status}）`);
  return data as T;
}

interface Store {
  account: Account | null;
  state: AppState | null;
  llm: { enabled: boolean; model: string | null };
  today: string;
  /** 正在查看示例数据（与用户自己的数据分开存放） */
  demo: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  /** 调用接口后自动刷新全局状态 */
  act: <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;
}

export const StoreContext = createContext<Store | null>(null);

export function useStoreValue(): Store {
  const [account, setAccount] = useState<Account | null>(null);
  const [state, setState] = useState<AppState | null>(null);
  const [llm, setLlm] = useState<Store['llm']>({ enabled: false, model: null });
  const [today, setToday] = useState('');
  const [demo, setDemo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const info = await api<Account>('/account');
      setAccount(info);
      setError(null);
      if (!info.privacyAccepted) { setState(null); return; }
      const r = await api<{ state: AppState; llm: Store['llm']; today: string; demo: boolean }>('/state');
      setState(r.state);
      setDemo(r.demo);
      setLlm(r.llm);
      setToday(r.today);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  const act = useCallback(
    async <T,>(path: string, init?: { method?: string; body?: unknown }) => {
      const r = await api<T>(path, init);
      await refresh();
      return r;
    },
    [refresh],
  );

  useEffect(() => {
    void refresh();
    const reload = (event: StorageEvent) => { if (event.key === null || (event.key === sessionKey && event.oldValue)) location.reload(); };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) location.reload(); };
    window.addEventListener('storage', reload);
    window.addEventListener('pageshow', restore);
    return () => {
      window.removeEventListener('storage', reload);
      window.removeEventListener('pageshow', restore);
    };
  }, [refresh]);

  useEffect(() => {
    const resume=()=>{ if (!document.hidden && account?.privacyAccepted) void refresh(); };
    document.addEventListener('visibilitychange',resume);
    return ()=>document.removeEventListener('visibilitychange',resume);
  }, [account?.privacyAccepted, refresh]);

  return { account, state, llm, today, demo, error, refresh, act };
}

export function useStore() {
  const s = useContext(StoreContext);
  if (!s) throw new Error('StoreContext missing');
  return s;
}
