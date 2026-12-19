import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import vm from 'node:vm';

async function start(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'lushu-test-'));
  const env = { PATH: process.env.PATH, LUSHU_TEST: '1', DATA_FILE: join(dir, 'legacy.json'),
    DB_FILE: join(dir, 'db.sqlite'), NODE_ENV: 'production', AUTH_REQUIRED: '0',
    HOST: '127.0.0.1', PORT: '0', BACKUP_DIR: join(dir, 'backups'), ...options };
  const service = spawn(process.execPath, ['--experimental-strip-types', '--experimental-sqlite', '--no-warnings', 'server/index.ts', '--serve-dist'], {env});
  service.stderr.pipe(process.stderr);
  t.after(async () => {
    if (service.exitCode == null && service.signalCode == null) {
      const closed = once(service, 'close');
      service.kill();
      await closed;
    }
    rmSync(dir, {recursive:true, force:true});
  });
  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server start timeout')), 8000);
    let out = '';
    const onData = (chunk) => {
      out += String(chunk);
      const m = out.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) {
        clearTimeout(timer);
        service.stdout.off('data', onData);
        resolve(m[0]);
      }
    };
    service.stdout.on('data', onData);
    service.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited early: ${code}\n${out}`));
    });
  });
  async function api(path, token, body, method, status = 200) {
    const res = await fetch(base + '/api/' + path, {
      method: method || (body ? 'POST' : 'GET'),
      headers: { 'Content-Type':'application/json', ...(token && {Authorization:'Bearer ' + token}) },
      body: body && JSON.stringify(body),
    });
    const data = await res.json();
    assert.equal(res.status, status, path + ' ' + (data.error || res.status));
    return data;
  }
  async function guest(deviceId) {
    const session = await api('auth/anonymous', null, {deviceId});
    const info = await api('account', session.token);
    assert.equal(info.loggedIn, false);
    assert.equal(info.anonymous, true);
    if (!info.privacyAccepted) await api('account/privacy', session.token, {version:info.privacyVersion});
    return {...session, version:info.privacyVersion};
  }
  return {base, api, guest, env, dir};
}

test('production: anonymous isolation, consent, deletion and routing', async t => {
  const {base,api,guest} = await start(t, {SMS_DEV_MODE:'1',OPERATOR_NAME:'路书测试'});
  for (const path of ['state','export','account']) await api(path,null,null,'GET',401);
  assert.equal((await api('public/records')).loggedIn, false);
  const {token} = await api('auth/anonymous', null, {});
  await api('state',token,null,'GET',403);
  await api('account/privacy',token,{version:'old'},'POST',400);
  const a = await guest(), b = await guest();
  assert.notEqual(a.userId,b.userId);
  assert.equal((await guest(a.deviceId)).userId,a.userId);
  await api('profile',a.token,{name:'example'},'PUT');
  assert.equal((await api('state',b.token)).state.profile.name,'');
  assert.equal((await api('state',b.token)).state.profile.permissions.useFinance,false);
  assert.equal((await api('export',a.token)).profile.name,'example');
  const response = await api('auth/sms/send',a.token,{phone:'13900000000'},'POST',503);
  assert.ok(!response.devCode);
  await api('account',a.token,null,'DELETE');
  await api('state',a.token,null,'GET',401);
  await api('state',b.token);
  for (const [path,pattern] of [['/',/开始使用路书/],['/records.html',/我的记录 · 路书/],['/legal/privacy.html',/路书测试/],['/legal/terms.json',/paragraphs/]]) {
    const r=await fetch(base+path);
    assert.equal(r.status,200);
    assert.match(await r.text(),pattern);
  }
});

test('financial goal suggestions honor explicit consent and withdrawal', async t => {
  const {api,guest} = await start(t);
  const {token} = await guest();
  const acceptsIncome = async () => (await api('goals/suggestions', token))
    .some(s => s.reason.includes('按你的收入'));
  const initial = await api('profile',token,{annualIncome: 24, monthlyExpense: 1,
    permissions:{useFinance:'false', useJournal:false}},'PUT');
  assert.equal(initial.permissions.useFinance,false);
  assert.equal(await acceptsIncome(),false);
  await api('profile',token,{permissions:{useFinance:true}},'PUT');
  assert.equal(await acceptsIncome(),true);
  const updated = await api('profile',token,{permissions:{useFinance:false}},'PUT');
  assert.equal(updated.permissions.useJournal,false);
  assert.equal(await acceptsIncome(),false);
});

test('mock SMS: upgrade preserves guest data and revokes previous sessions', async t => {
  const {api,guest} = await start(t, {NODE_ENV:'development',AUTH_REQUIRED:'1'});
  const a = await guest();
  const old = await guest(a.deviceId);
  await api('profile',a.token,{name:'guest'},'PUT');
  const phone = '13900000000';
  const {devCode} = await api('auth/sms/send',a.token,{phone});
  const account = await api('auth/sms/login',a.token,{phone,code:devCode});
  assert.ok(account.claimed);
  assert.equal((await api('account',account.token)).loggedIn,true);
  assert.equal((await api('state',account.token)).state.profile.name,'guest');
  await api('state',old.token,null,'GET',401);
  await api('auth/logout',account.token,{});
  await api('state',account.token,null,'GET',401);
  assert.notEqual((await guest(a.deviceId)).userId,a.userId);
});

test('cloud AI: opt-in, withdrawal, per-user and shared quotas, local fallback', async t => {
  let calls = 0;
  const model = createServer((req,res) => {
    calls++;
    res.writeHead(200, {'Content-Type':'application/json'});
    res.end(JSON.stringify({choices:[{message:{content:'{"suggestions":[]}'}}],usage:{total_tokens:15}}));
  });
  model.listen(0,'127.0.0.1');
  await once(model,'listening');
  t.after(()=>model.close());
  const {api,guest} = await start(t, {NODE_ENV:'development',AUTH_REQUIRED:'1',LLM_API_KEY:'mock',LLM_PROVIDER:'Test',
    LLM_BASE_URL:'http://127.0.0.1:'+model.address().port, AI_GUEST_DAILY:'2', AI_TOTAL_TOKENS:'45',
    ADMIN_USERNAME:'hanxusong', ADMIN_PASSWORD:'test-admin-password'});
  const a = await guest(), b = await guest();
  const allow = (x,enabled) => api('account/ai',x.token,{enabled,version:x.version,provider:'Test'});
  const suggest = x => api('goals/suggestions',x.token);
  await suggest(a);
  assert.equal(calls,0);
  await allow(a,true);
  await suggest(a);
  assert.equal(calls,1);
  await allow(a,false);
  await suggest(a);
  assert.equal(calls,1);
  await allow(a,true);
  await suggest(a);
  await suggest(a);
  assert.equal(calls,2);
  await allow(b,true);
  await suggest(b);
  await suggest(b);
  assert.equal(calls,3);
  assert.equal((await api('account',b.token)).aiRemaining,0);
  const adminLogin = await api('auth/password/login', null, {username:'hanxusong', password:'test-admin-password'});
  const adminAccount = await api('account', adminLogin.token);
  assert.equal(adminAccount.role, 'admin');
  assert.equal(adminAccount.aiUnlimited, true);
  assert.equal(adminAccount.aiRemaining, null);
  await allow({token: adminLogin.token, version: adminAccount.privacyVersion}, true);
  await suggest({token: adminLogin.token});
  await suggest({token: adminLogin.token});
  assert.equal(calls, 5);
});

test('SQLite: snapshot while running, checked restore and no overwrite',async t => {
  const {guest,env,dir}=await start(t);
  const a=await guest();
  const opts={env,encoding:'utf8',stdio:'pipe'};
  const archive=execFileSync('bash',['ops/backup.sh'],opts).trim();
  const destination=join(dir,'restored.db');
  execFileSync('bash',['ops/restore.sh',archive,destination],opts);
  assert.throws(()=>execFileSync('bash',['ops/restore.sh',archive,destination],opts));
  const count=execFileSync(process.execPath,['--experimental-sqlite','--no-warnings','-e',
    "const db=new (require('node:sqlite').DatabaseSync)(process.argv[1]); console.log(db.prepare('SELECT count(*) AS n FROM users WHERE id=?').get(process.argv[2]).n)",destination,a.userId],opts);
  assert.equal(Number(count),1);
  const sessions = execFileSync(process.execPath,['--experimental-sqlite','--no-warnings','-e',
    "const db=new (require('node:sqlite').DatabaseSync)(process.argv[1]); console.log(db.prepare('SELECT count(*) AS n FROM sessions').get().n)",destination],opts);
  assert.equal(Number(sessions),0);
});

test('mini program: page dependencies, guest and production server selection',async () => {
  const read = file => readFileSync('miniprogram/'+file,'utf8');
  for (const file of readdirSync('miniprogram',{recursive:true})) {
    if (file.endsWith('.js')) new vm.Script(read(file), {filename:file});
    if (file.endsWith('.json')) JSON.parse(read(file));
  }
  for(const page of JSON.parse(read('app.json')).pages) for(const ext of ['.js','.wxml']) assert.ok(read(page+ext));
  for (const envVersion of ['trial','release']) {
    const module={exports:{}};
    let sent=0;
    const wx={getAccountInfoSync:()=>({miniProgram:{envVersion}}),getStorageSync:()=> 'old',
      removeStorageSync:()=>{}, request:opts=>{sent++;opts.success({statusCode:401})}};
    new vm.Script(read('utils/api.js')).runInNewContext({wx,module,getApp:()=>({clearSession(){}})});
    assert.equal(module.exports.server(),'https://api.lushu.space');
    await assert.rejects(module.exports.request('/account'),e=>e.expired);
    assert.equal(sent,1);
  }
});

test('daily review keeps life stories and questions separate from check-ins', async t => {
  let result, prompt;
  const model = createServer(async (req,res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    prompt = JSON.parse(body).messages[0].content;
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(result)}}]}));
  });
  model.listen(0,'127.0.0.1');
  await once(model,'listening');
  t.after(()=>model.close());
  const {api,guest} = await start(t, {NODE_ENV:'development',AUTH_REQUIRED:'1',LLM_API_KEY:'mock',LLM_PROVIDER:'Test',
    LLM_BASE_URL:'http://127.0.0.1:'+model.address().port, LLM_MODEL:'test-model', AI_GUEST_DAILY:'60'});
  const {token,version} = await guest();
  const habit = await api('habits',token,{title:'每天看微信读书'});
  const date = '2026-12-19';
  const ask = content => api('journal/reply',token,{date,messages:[
    {role:'user',content:'今天那个梳理目标岗位也做完了'},
    {role:'assistant',content:'已帮你记上：「梳理目标岗位并列出10个匹配岗位」完成。'},
    {role:'user',content},
  ]});
  const story = '嗯今天的话我看了四个小时的书看的是那个跳着踢踏舞去上班你知道这本书吗';
  assert.match((await ask(story)).reply,/这本书/);
  await api('account/ai',token,{enabled:true,version,provider:'Test'});
  assert.deepEqual(await ask('你用的什么模型啊'),{reply:'当前用的是 test-model。'});
  assert.equal(prompt,undefined); // 查询配置不消耗模型调用
  result = {reply:'那是旧版模型名称回答里的固定文案。'};
  const followUp = await api('journal/reply',token,{date,messages:[
    {role:'user',content:'你用的什么模型啊'},
    {role:'assistant',content:'我是路书，当前配置的云端模型是 test-model。这条回答由路书直接提供。'},
    {role:'user',content:'你为什么要跟我说这条答案有路数直接提供'},
  ]});
  assert.deepEqual(followUp,result);
  assert.match(prompt,/旧版模板/);
  // 即使模型主动返回操作，普通聊天也不能触发写入。
  for (const [intent,content] of [
    ['log','今天微信读书看了四个小时'],
    ['log','今天的任务都做完了'],
    ['log','昨天朋友帮我打卡'],
    ['log','我说的是“帮我打卡”，不是让你操作'],
    ['update_habit','我觉得这个习惯有点难'],
    ['create_habit','我想养成每天运动的习惯'],
    ['create_goal','帮我分析一下怎么制定目标'],
    ['create_goal','建立目标很难'],
    ['update_goal','目标截止日期是几号？'],
    ['replan','这周任务太难了'],
    ['replan','明天的计划往后推两天会怎么样？'],
    ['replan','提前完成任务很开心'],
    ['replan','不要帮我把今天的任务挪到明天'],
    ['replan','撤销会影响哪些任务？'],
  ]) {
    result = {intent,reply:'我们聊聊吧。',habit:{title:'误改',target:'误改'},habitLogs:[{id:habit.id,done:true}]};
    assert.deepEqual(await ask(content),{reply:result.reply},content);
    assert.doesNotMatch(prompt,/planOps|habitLogs|create_goal|旧版模板/,content);
  }
  result = {intent:'update_habit',reply:'已经修改',habit:{title:'误改',target:'误改'}};
  assert.equal((await ask('帮我给微信读书打卡')).created,undefined);
  assert.match(prompt,/planOps/);
  assert.equal((await api('state',token)).state.habits[0].title,habit.title);
  result = {intent:'create_goal',goal:{title:'旧目标',weeks:5},reply:'已经创建'};
  assert.equal((await ask('今天挺开心')).created,undefined);
  result = {intent:'chat',reply:'你好！',habitLogs:[{id:habit.id,done:true}]};
  assert.deepEqual(await ask('你好'),{reply:'你好！'});
  result = {intent:'log',reply:'这本书讲的是巴菲特。',habitLogs:[{id:habit.id,done:true}]};
  assert.deepEqual(await ask(story),{reply:result.reply});
  await api('habits/'+habit.id+'/log',token,{date,done:true,value:'原记录'});
  result = {intent:'log',reply:'已帮你打卡',habitLogs:[{id:habit.id,done:true}]};
  assert.deepEqual(await ask('今天看了四小时的书'),{reply:'今天读的内容里，有没有哪一点让你特别想记下来？'});
  result = {intent:'log',reply:'已帮你记上',habitLogs:[{id:habit.id,done:false}]};
  assert.match((await ask(story)).reply,/这本书/);
  assert.match((await ask('只想记录一下今天的生活')).reply,/经历/);
  assert.match((await ask('只想记录一下今天，不用帮我打卡')).reply,/经历/);
  const {state} = await api('state',token);
  assert.equal(state.habits.find(h=>h.id===habit.id).logs[0].value,'原记录');
  result = {intent:'log',reply:'已帮你打卡',habitLogs:[{id:habit.id,done:false}]};
  const ambiguous = await ask('帮我打卡');
  assert.match(ambiguous.reply,/哪个习惯/);
  assert.equal(ambiguous.created,undefined);
  result = {intent:'log',reply:'已帮你打卡',habitLogs:[{id:habit.id,done:false}]};
  assert.equal((await ask('微信读书今天没做到，帮我打卡')).created,'1');
});

test('review restores saved messages, subsequent replies and legacy chats without duplication', async t => {
  const {api,guest} = await start(t);
  const {token} = await guest();
  const date = '2026-12-19';
  const history = async () => (await api('review/opening?date='+date,token)).messages;
  const send = async messages => {
    const {reply} = await api('journal/reply',token,{messages,date});
    return [...messages,{role:'assistant',content:reply}];
  };
  const save = async messages => {
    const draft = await api('journal/extract',token,{messages,date});
    assert.deepEqual(draft.messages,messages);
    await api('journal',token,draft);
  };
  const first = await send([{role:'assistant',content:'今天怎么样？'},{role:'user',content:'今天读了一本书'}]);
  await save(first);
  assert.deepEqual(await history(),first);
  const legacy = await send([{role:'assistant',content:'重新开场'},{role:'user',content:'我消息记录怎么没了'}]);
  const restored = [...first,...legacy.slice(1)];
  assert.deepEqual(await history(),restored);
  const next = await send([...restored,{role:'user',content:'晚上还去散步了'}]);
  assert.deepEqual(await history(),next);
  await save(restored); // 整理期间又有新消息
  assert.deepEqual(await history(),next);
  await save(next);
  assert.deepEqual(await history(),next);
  assert.equal((await api('review/opening?date=2026-12-20',token)).messages,undefined);
  assert.equal((await api('review/opening?date='+date,(await guest()).token)).messages,undefined);
  const long = await send([...next,...Array.from({length:42},(_,i)=>({role:i%2?'assistant':'user',content:'消息'+i})),
    {role:'user',content:'今天很开心'}]);
  await save(long);
  assert.deepEqual(await history(),long);
  const full = await send([...long,...Array.from({length:40},(_,i)=>({role:i%2?'assistant':'user',content:'继续'+i})),
    {role:'user',content:'最后一条'}]);
  assert.deepEqual(await history(),full.slice(-80));
  await save(full.slice(-80));
  assert.deepEqual(await history(),full.slice(-80));
});

test('review fallback never turns assistant prompts or stale topics into creation requests', async t => {
  const {api,guest} = await start(t);
  const {token} = await guest();
  const user = content => ({role:'user',content});
  const assistant = content => ({role:'assistant',content});
  const messages = [
    user('今天那个梳理目标岗位也做完了'),assistant('已帮你记上。'),
    user('我看了四小时的书'),assistant('想帮你打卡。'),
    user('我消息记录怎么没了'),assistant('我们可以接着聊。'),
  ];
  const ask = (text,history=messages) => api('journal/reply',token,{messages:[...history,user(text)]});
  assert.deepEqual(await ask('你说句话'),{reply:'我在呢。很高兴见到你！'});
  messages.push(user('你说句话'),assistant('嗯，我记下了。昨晚大概几点睡的？今晚打算几点休息？'));
  assert.match((await ask('我让你说句话你记下啥了')).reply,/不需要打卡/);
  messages.push(user('我让你说句话你记下啥了'),assistant('我在这儿呢。'));
  assert.match((await ask('你是谁呀')).reply,/我是路书/);
  messages.push(user('你是谁呀'),assistant('我是路书。'));
  assert.deepEqual(await ask('你用的什么模型啊'),{reply:'当前对话使用路书的本地规则，云端模型暂未启用或不可用。'});
  for (const text of ['你好','今天挺开心','这个问题怎么解决？','明年3月','每周5小时']) {
    const r = await ask(text);
    assert.equal(r.created,undefined);
    assert.doesNotMatch(r.reply,/梳理目标岗位|计划在什么时候|几点睡|我记下了|明天只能/);
  }
  const reading = await api('habits',token,{title:'每天微信读书'});
  const old = [user('帮我建立阅读习惯'),assistant('已经帮你建好习惯。如果想定个具体触发场景或标准，随时告诉我。')];
  for (const text of ['下班后散步真舒服','今天微信读书看了半小时','帮我记录一下今天的生活','都做完了','别帮我打卡']) {
    assert.equal((await ask(text,old)).created,undefined,text);
  }
  assert.equal((await ask('帮我给微信读书打卡')).created,'1');
  const saved = (await api('state',token)).state.habits.find(h=>h.id===reading.id);
  assert.equal(saved.target,'');
  assert.equal(saved.logs[0].done,true);
  const startGoal = '帮我定个考PMP的目标';
  const prompt = (await ask(startGoal)).reply;
  assert.match(prompt,/什么时候前完成/);
  const pending = [...messages,user(startGoal),assistant(prompt)];
  assert.doesNotMatch((await ask('今天看了四小时的书',pending)).reply,/PMP|期限|什么时候前完成/);
  assert.equal((await ask('3个月',[...pending,user('算了'),assistant('好的')])).created,undefined);
  assert.equal((await ask('3个月，每周5小时',pending)).created,'1');
  const habit = '帮我建一个早起的习惯';
  const time = (await ask(habit)).reply;
  assert.equal((await ask('每天早上8点',[user(habit),assistant(time)])).created,'1');
  const {state} = await api('state',token);
  assert.deepEqual(state.goals.map(g=>g.title),['考PMP']);
  assert.equal(state.habits.length,2);
});
