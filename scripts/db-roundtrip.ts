// 检查数据存进 SQLite 再读出来是否和原来完全一致。用法：
//   node --experimental-strip-types --experimental-sqlite --no-warnings scripts/db-roundtrip.ts [某个 db.json]
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
process.env.LUSHU_TEST = '1';
const sandbox = mkdtempSync(join(tmpdir(), 'lushu-roundtrip-'));
process.env.DB_FILE = join(sandbox, 'test.db');
process.env.DATA_FILE = join(sandbox, 'source.json');
process.on('exit', () => rmSync(sandbox, { recursive:true,force:true }));
const { emptyState } = await import('../server/db.ts');
const { createUser, ensureSpace } = await import('../server/store/accounts.ts');
const { loadSpace, saveSpace } = await import('../server/store/spaces.ts');
const { demoState } = await import('../server/seed.ts');

/** 和存储层一样的规范化：去掉 undefined，习惯每天只留最后一条 */
function normalize(s: any) {
  const c = JSON.parse(JSON.stringify(s));
  for (const h of c.habits) {
    const m = new Map();
    for (const l of h.logs) m.set(l.date, l);
    h.logs = [...m.values()];
  }
  for (const g of c.goals) g.tasks = g.tasks.map((t: any) => ({ ...t, goalId: g.id }));
  return c;
}

function diff(a: any, b: any, path = ''): string[] {
  if (isDeepStrictEqual(a, b)) return [];
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return [`${path}: ${JSON.stringify(a)?.slice(0, 80)} ≠ ${JSON.stringify(b)?.slice(0, 80)}`];
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].flatMap((k) => diff(a[k], b[k], `${path}.${k}`)).slice(0, 20);
}

const files = process.argv.slice(2);
const cases: [string, any][] = files.length ? files.map((f) => [f, { ...emptyState(), ...JSON.parse(readFileSync(f, 'utf8')) }]) : [['demo', demoState()]];
let failed = 0;
for (const [name, data] of cases) {
  const u = createUser();
  const sid = ensureSpace(u.id, 'main');
  const l = loadSpace(sid, emptyState);
  l.state = data;
  const n = saveSpace(l);
  const back = loadSpace(sid, emptyState).state;
  const want = normalize({ ...data, meta: { ...data.meta, demo: false } });
  const got = normalize(back);
  const d = diff(want, got);
  // 第二次保存不应该写任何行
  const again = saveSpace(loadSpace(sid, emptyState));
  console.log(`${name}: 写入 ${n} 行，目标 ${data.goals.length}，任务 ${data.goals.reduce((s: number, g: any) => s + g.tasks.length, 0)}，复盘 ${data.journals.length}，习惯打卡 ${data.habits.reduce((s: number, h: any) => s + h.logs.length, 0)}；重新保存写入 ${again} 行；${d.length ? '不一致' : '完全一致'}`);
  if (d.length || again) { failed++; d.forEach((x) => console.log('   ', x)); }
}
process.exit(failed ? 1 : 0);
