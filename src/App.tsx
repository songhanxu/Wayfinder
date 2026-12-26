import { useEffect, useState } from 'react';
import { Compass, Mic, Route, User, Loader2 } from 'lucide-react';
import { StoreContext, useStoreValue } from './lib/api';
import { AsyncButton } from './components/ui';
import Today from './pages/Today';
import Goals from './pages/Goals';
import Records, { Review } from './pages/Journal';
import Explore from './pages/Explore';
import Profile from './pages/Profile';
import Welcome from './pages/Welcome';

/** journal = 复盘（底部中间按钮）；records = “我的 → 记录” */
export type Tab = 'today' | 'goals' | 'journal' | 'records' | 'explore' | 'profile';

export interface Nav {
  go: (t: Tab, opts?: { goalId?: string; habitId?: string; startChat?: boolean; createGoal?: boolean }) => void;
  focus: { goalId?: string; habitId?: string; startChat?: boolean; createGoal?: boolean };
}

export default function App() {
  const store = useStoreValue();
  const [tab, setTab] = useState<Tab>(() => (location.hash.slice(1) as Tab) || 'today');
  const [focus, setFocus] = useState<Nav['focus']>({});

  useEffect(() => {
    history.replaceState(null, '', '#' + tab);
    window.scrollTo(0, 0);
  }, [tab]);

  const nav: Nav = {
    go: (t, opts = {}) => {
      setFocus(opts);
      setTab(t);
    },
    focus,
  };

  if (store.account && !store.account.privacyAccepted) {
    const version = store.account.privacyVersion;
    return <main className="shell"><section className="welcome stack">
      <h1>欢迎使用路书</h1>
      <p>请先阅读 <a href="/legal/privacy.html" target="_blank" rel="noopener">《隐私政策》</a> 和
        <a href="/legal/terms.html" target="_blank" rel="noopener">《用户协议》</a>。云端 AI 默认关闭，可在「我的」中单独开启。</p>
      <AsyncButton onClick={() => store.act('/account/privacy', { body: { version } })}>同意并继续</AsyncButton>
      {store.error && <p className="error">{store.error}</p>}
    </section></main>;
  }

  if (!store.state) {
    return (
      <div className="shell">
        <div className="welcome">
          {store.error ? <p className="error">{store.error}</p> : <Loader2 className="spin" />}
        </div>
      </div>
    );
  }

  const fresh = !store.state.profile.name && store.state.goals.length === 0 && store.state.journals.length === 0;

  return (
    <StoreContext.Provider value={store}>
      <div className="shell">
        {fresh ? (
          <Welcome onStart={() => nav.go('goals', { createGoal:true })} />
        ) : (
          <>
            {store.demo && (
              <div className="demo-bar" role="status">
                <span className="grow">正在查看示例：小周，边上班边备考雅思。你自己的数据不受影响。</span>
                <button className="btn small" onClick={() => store.act('/demo/exit', { method: 'POST' })}>退出示例</button>
              </div>
            )}
            <header className="topbar">
              <div className="brand">
                <Compass size={20} />
                路书
                <span className="chip">{store.llm.enabled ? 'AI 生成内容仅供参考' : '规则分析'}</span>
              </div>
            </header>
            {tab === 'today' && <Today nav={nav} />}
            {tab === 'goals' && <Goals nav={nav} />}
            {tab === 'journal' && <Review nav={nav} />}
            {tab === 'records' && <Records nav={nav} />}
            {tab === 'explore' && <Explore nav={nav} />}
            {tab === 'profile' && <Profile nav={nav} />}
            <nav className="nav" aria-label="主导航">
              <NavBtn tab="today" cur={tab} set={nav.go} icon={<Compass size={21} />} text="今日" />
              <NavBtn tab="goals" cur={tab} set={nav.go} icon={<Route size={21} />} text="计划" />
              <button className="mic" aria-label="今日复盘" aria-current={tab === 'journal' ? 'page' : undefined} onClick={() => nav.go('journal', { startChat: true })}>
                <Mic size={24} />
              </button>
              <NavBtn tab="profile" cur={tab === 'explore' || tab === 'records' ? 'profile' : tab} set={nav.go} icon={<User size={21} />} text="我的" />
            </nav>
          </>
        )}
      </div>
    </StoreContext.Provider>
  );
}

function NavBtn({ tab, cur, set, icon, text }: { tab: Tab; cur: Tab; set: Nav['go']; icon: React.ReactNode; text: string }) {
  return (
    <button aria-current={cur === tab ? 'page' : undefined} onClick={() => set(tab)}>
      {icon}
      {text}
    </button>
  );
}
