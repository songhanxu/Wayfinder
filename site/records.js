// 我的记录：只读展示。数据来自 /api/public/records（服务器按账户汇总好的公开字段）
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const MOOD = ['', '很低落', '有点低落', '平静', '不错', '很好'];
const MOOD_COLOR = ['', '#e5484d', '#b86a00', '#8e8e93', '#2a6ff0', '#06a05a'];
const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const label = (s) => { const d = parse(s); return `${d.getMonth() + 1}月${d.getDate()}日`; };

window.addEventListener('storage', event => {
  if (event.key === 'lushu.session' || event.key === null) location.reload();
});
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});

async function load() {
  // 已登录的 App 可以把 token 带到网页：/records.html#t=xxx（只放在地址的 # 后面，不会发到服务器日志）
  const t = new URLSearchParams(location.hash.slice(1)).get('t');
  if (t) { sessionStorage.setItem('lushu-token', t); history.replaceState(null, '', location.pathname); }
  const token = sessionStorage.getItem('lushu-token') || localStorage.getItem('lushu.session');
  const r = await fetch('./api/public/records', { headers: token ? { Authorization: 'Bearer ' + token } : {} });
  if (r.status === 403) throw new Error('请先进入路书，阅读并确认最新的隐私政策。');
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || '加载失败');
  return r.json();
}

function tiles(s) {
  const t = (k, v, unit = '') => `<div class="tile"><div class="k">${k}</div><div class="v">${v}<small>${unit}</small></div></div>`;
  return `<div class="tiles">
    ${t('本周完成', `${s.weekDone}/${s.weekTotal}`, '项')}
    ${t('连续复盘', s.streak, '天')}
    ${t('近 14 天复盘', s.journals14, '次')}
    ${t('习惯打卡', s.habitDone14, '次')}
  </div>`;
}

function goals(list) {
  if (!list.length) return '';
  return `<h2 class="sec">目标进度</h2><div class="group">${list.map((g) => `
    <div class="goal">
      <div class="top"><span class="t">${esc(g.title)}</span><span class="m">${g.fixed ? '考试' : '截止'} ${label(g.deadline)} · 还有 ${g.daysLeft} 天</span></div>
      <div class="bar" role="img" aria-label="已完成 ${g.rate}%，此刻应完成 ${g.expected}%"><i style="width:${g.rate}%"></i><b style="left:${g.expected}%"></b></div>
      <div class="note">已完成 <b>${g.rate}%</b>（${g.done}/${g.total} 项） · 竖线是此刻应完成的位置
        ${g.rate + 10 < g.expected ? ' <span class="tag amber">落后</span>' : g.rate >= g.expected ? ' <span class="tag green">按计划</span>' : ''}</div>
    </div>`).join('')}</div>`;
}

/** 近 14 天每天完成的任务数和习惯打卡数：分组柱状图 */
function chart(days) {
  // 窄屏用更窄的画布，字号不会被缩得太小
  const narrow = window.matchMedia('(max-width: 600px)').matches;
  const W = narrow ? 340 : 680, H = narrow ? 200 : 210, L = 24, R = 6, T = 12, B = 26;
  const pw = W - L - R, ph = H - T - B;
  const max = Math.max(2, ...days.map((d) => Math.max(d.tasks, d.habits)));
  const step = Math.ceil(max / 3);
  const top = step * 3;
  const y = (v) => T + ph - (v / top) * ph;
  const slot = pw / days.length;
  const bw = Math.min(14, (slot - 6) / 2);
  const grid = [0, step, step * 2, top].map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--grid)"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="var(--ink-2)">${v}</text>`).join('');
  // 顶端 4px 圆角、底部贴着基线的柱子
  const bar = (x, v, c) => {
    if (!v) return '';
    const h = Math.max(2, y(0) - y(v)), r = Math.min(4, h / 2, bw / 2);
    return `<path d="M${x},${y(0)} v${-(h - r)} q0,${-r} ${r},${-r} h${bw - 2 * r} q${r},0 ${r},${r} v${h - r} z" fill="${c}"/>`;
  };
  const bars = days.map((d, i) => {
    const cx = L + slot * i + slot / 2;
    return bar(cx - bw - 1, d.tasks, 'var(--s1)') + bar(cx + 1, d.habits, 'var(--s2)');
  }).join('');
  const every = narrow ? 4 : 2;
  const xl = days.map((d, i) => ((days.length - 1 - i) % every === 0) && `<text x="${L + slot * i + slot / 2}" y="${H - 8}" text-anchor="middle" font-size="11" fill="var(--ink-2)">${i === days.length - 1 ? '今天' : label(d.date).replace('月', '/').replace('日', '')}</text>`).filter(Boolean).join('');
  const hits = days.map((d, i) => `<rect class="hit" data-i="${i}" x="${L + slot * i}" y="${T}" width="${slot}" height="${ph}" fill="transparent"/>`).join('');
  const rows = days.map((d) => `<tr><td>${label(d.date)} ${WEEK[parse(d.date).getDay()]}</td><td>${d.tasks}</td><td>${d.habits}</td></tr>`).join('');
  return `<h2 class="sec">近 14 天</h2>
  <div class="chart-card">
    <div class="chart-head"><b>每天完成了多少</b><div class="legend"><span style="--c:var(--s1)">任务</span><span style="--c:var(--s2)">习惯打卡</span></div></div>
    <div class="chart" id="chart">
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="近 14 天每天完成的任务数和习惯打卡数">
        ${grid}${bars}${xl}
        <line id="cross" y1="${T}" y2="${T + ph}" stroke="var(--ink-3)" stroke-dasharray="3 3" opacity="0"/>
        ${hits}
      </svg>
      <div class="tip" id="tip"></div>
    </div>
    <details class="table"><summary>查看数据表</summary><table><thead><tr><th>日期</th><th>任务</th><th>习惯打卡</th></tr></thead><tbody>${rows}</tbody></table></details>
  </div>`;
}

function bindChart(days) {
  const svg = $('#chart svg'), tip = $('#tip'), cross = $('#cross');
  if (!svg) return;
  const show = (el) => {
    const i = Number(el.dataset.i), d = days[i];
    const r = el.getBoundingClientRect(), box = $('#chart').getBoundingClientRect();
    const x = Number(el.getAttribute('x')) + Number(el.getAttribute('width')) / 2;
    cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.setAttribute('opacity', 1);
    tip.innerHTML = `<div style="margin-bottom:4px;color:var(--ink-2)">${label(d.date)} ${WEEK[parse(d.date).getDay()]}</div>
      <div class="r" style="--c:var(--s1)"><i></i>任务<b>${d.tasks}</b></div><div class="r" style="--c:var(--s2)"><i></i>习惯打卡<b>${d.habits}</b></div>`;
    const left = Math.min(Math.max(r.left - box.left + r.width / 2, 70), box.width - 70);
    tip.style.left = left + 'px';
    tip.style.top = '64px';
    tip.classList.add('on');
  };
  const hide = () => { tip.classList.remove('on'); cross.setAttribute('opacity', 0); };
  svg.querySelectorAll('.hit').forEach((el) => {
    el.addEventListener('pointerenter', () => show(el));
    el.addEventListener('pointerdown', () => show(el));
  });
  svg.addEventListener('pointerleave', hide);
}

function timeline(list) {
  if (!list.length) return `<h2 class="sec">最近的复盘</h2><div class="group"><div class="empty"><h3>还没有复盘</h3>在 App 里花两分钟说说今天，这里就会出现记录。</div></div>`;
  return `<h2 class="sec">最近的复盘</h2><div class="group">${list.map((j) => {
    const d = parse(j.date);
    return `<div class="day">
      <div class="d"><b>${d.getDate()}</b><span>${WEEK[d.getDay()]}</span></div>
      <div class="grow">
        <div class="meta"><span class="dot" style="background:${MOOD_COLOR[j.mood] || '#8e8e93'}"></span>${MOOD[j.mood] || ''} · 压力 ${j.stress}/5${j.bedtime ? ` · ${esc(j.bedtime)} 入睡` : ''}</div>
        <div class="sum">${esc(j.summary)}</div>
        ${j.progress ? `<div class="meta">${esc(j.progress)}</div>` : ''}
      </div>
    </div>`;
  }).join('')}</div>`;
}

(async () => {
  try {
    const d = await load();
    if (!d.loggedIn) {
      sessionStorage.removeItem('lushu-token');
      $('#sub').textContent = '记录只对你自己可见。';
      $('#app').insertAdjacentHTML('beforeend', `<div class="group" style="margin-top:24px"><div class="empty"><h3>在 App 里打开</h3><a href="/app/">进入路书</a>，或从手机端的“我的”打开个人记录。</div></div>`);
      return;
    }
    $('#title').textContent = d.name ? `${d.name}的记录` : '我的记录';
    $('#sub').textContent = `只有你自己能看到 · 更新于 ${label(d.today)}`;
    if (!d.goals.length && !d.journals.length) {
      $('#app').insertAdjacentHTML('beforeend', `<div class="group" style="margin-top:24px"><div class="empty"><h3>这里还是空的</h3>在 App 里设定一个目标、做一次复盘，这里就会出现你的记录。</div></div>`);
    } else {
      $('#app').insertAdjacentHTML('beforeend', `<div style="margin-top:24px">${tiles(d.summary)}</div>${goals(d.goals)}${chart(d.days)}${timeline(d.journals)}`);
      bindChart(d.days);
    }
  } catch (e) {
    $('#sub').textContent = e.message;
  } finally {
    document.querySelector('.skeleton')?.remove();
  }
})();
