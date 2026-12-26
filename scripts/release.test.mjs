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

async function reviewModel(t, respond, options = {}) {
  const requests = [];
  const model = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const request = JSON.parse(body);
    requests.push(request);
    const answer = respond(request);
    if (typeof answer==="function") return answer(res);
    if (!answer) { res.writeHead(502).end(); return; }
    res.end(JSON.stringify({choices:[{message:answer}],usage:{total_tokens:4}}));
  });
  model.listen(0,'127.0.0.1');
  await once(model,'listening');
  t.after(()=>model.close());
  return {requests, ...await start(t, {NODE_ENV:'development', AUTH_REQUIRED:'1', LLM_API_KEY:'mock',
    LLM_PROVIDER:'Test', LLM_MODEL:'test-model', LLM_BASE_URL:'http://127.0.0.1:'+model.address().port, ...options})};
}

test('review sends actual messages and native tools, then returns model text', async t => {
  let mode = 'talk', habitId;
  const call = (id,name,args) => ({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
  const {api,guest,requests} = await reviewModel(t, request => {
    const last = request.messages.at(-1);
    if (mode === 'talk') return {content:'嘿，听出你在吐槽我。'};
    if (last.role === 'user') return {content:null,tool_calls:[call('query','get_plan',{})]};
    if (last.tool_call_id === 'query') return {content:null,tool_calls:[
      call('invalid','check_in',{kind:'habit',id:habitId,done:'是'}),
      call('missing','check_in',{kind:'habit',id:'another-accounts-habit',done:true}),
      call('write','check_in',{kind:'habit',id:habitId,done:true}),
    ]};
    if (mode === 'partial') return null;
    return {content:'阅读已打卡。'};
  }, {AI_GUEST_DAILY:'3'});
  const {token,version} = await guest();
  ({id:habitId} = await api('habits',token,{title:'每天阅读'}));
  const date = '2026-12-19';
  const ask = (messages, status = 200) => api('journal/reply',token,{date,messages},'POST',status);
  const user = content => ({role:'user',content});
  await ask([user('我说你是猪')],403);
  assert.equal(requests.length,0);
  await api('account/ai',token,{enabled:true,version,provider:'Test'});
  assert.deepEqual(await ask([user('你是什么模型'),{role:'assistant',content:'之前的回复'},user('我说你是猪')]),
    {reply:'嘿，听出你在吐槽我。'});
  assert.equal(requests[0].model,'test-model');
  assert.deepEqual(requests[0].messages.slice(1).map(m=>m.role),['user','assistant','user']);
  assert.equal(requests[0].messages.at(-1).content,'我说你是猪');
  assert.equal(requests[0].tool_choice,'auto');
  assert.equal(requests[0].response_format,undefined);
  assert.equal(requests[0].tools.length,10);
  mode = 'execute';
  assert.deepEqual(await ask([user('帮我给阅读打卡')]),{reply:'阅读已打卡。',created:'1'});
  const outputs = requests.at(-1).messages.filter(m=>m.role==='tool');
  assert.equal(JSON.parse(outputs[0].content).habits[0].id,habitId);
  assert.match(JSON.parse(outputs[1].content).error,/参数无效/);
  assert.match(JSON.parse(outputs[2].content).error,/不存在/);
  assert.equal(JSON.parse(outputs[3].content).done,true);
  assert.equal((await api('state',token)).state.habits[0].logs[0].done,true);
  mode = 'partial';
  await api('habits/'+habitId+'/log',token,{date,done:null});
  assert.deepEqual(await ask([user('再打一次卡')]),{error:'部分操作已保存，AI 暂未能生成回复。',created:'1'});
  assert.deepEqual((await api('review/opening?date='+date,token)).messages,[user('再打一次卡')]);
  await ask([user('额度用完了？')],429);
  assert.equal(requests.length,7);
});

test('review creates goals with the model inside the same metered turn', async t => {
  const deadline = new Date(Date.now()+90*86400000).toISOString().slice(0,10);
  const {api,guest,requests} = await reviewModel(t, request => {
    if (request.response_format) return {content:JSON.stringify({
      feasibility:{score:80,verdict:'可行',strengths:[],gaps:[],risks:[]},keywords:['阅读'],milestones:[],
    })};
    if (request.messages.at(-1).role === 'tool') return {content:'目标已创建。'};
    return {content:null,tool_calls:[{id:'goal',type:'function',function:{name:'create_goal',arguments:JSON.stringify({
      title:'读完一本书',deadline,deadlineType:'flexible',weeklyHours:3,
    })}}]};
  }, {AI_GUEST_DAILY:'1'});
  const {token,version} = await guest();
  await api('account/ai',token,{enabled:true,version,provider:'Test'});
  const messages = [{role:'user',content:`帮我建个读书目标，每周三小时，${deadline}前读完一本书`}];
  const {reply,created} = await api('journal/reply',token,{messages});
  assert.equal(reply,'目标已创建。');
  assert.equal(created,'1');
  assert.equal(requests.length,3);
  assert.equal(requests[1].response_format.type,'json_object');
  assert.equal((await api('state',token)).state.goals[0].title,'读完一本书');
});

test('review restores saved messages, subsequent replies and legacy chats without duplication', async t => {
  const {api,guest} = await reviewModel(t, request => ({
    content: request.response_format ? '{}' : '接着说吧。',
  }), {AI_GUEST_DAILY:'30'});
  const {token,version} = await guest();
  await api('account/ai',token,{enabled:true,version,provider:'Test'});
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

test('offline review preserves the message and reports AI unavailable', async t => {
  const {api,guest} = await start(t);
  const {token} = await guest();
  const messages = [{role:'user',content:'你是谁'}];
  const date = '2026-12-19';
  const failure = await api('journal/reply',token,{messages,date},'POST',503);
  assert.match(failure.error,/AI/);
  assert.deepEqual((await api('review/opening?date='+date,token)).messages,messages);
});

test('plan preview is scoped, exact, single-use and reversible across requests', async t => {
  let action, args;
  const {api,guest,requests,env}=await reviewModel(t, req=>{
    if(req.messages.at(-1).role==='tool') return {content:'工具返回'};
    return {content:null,tool_calls:[{id:'a',type:'function',function:{name:action,arguments:JSON.stringify(args)}}]};
  },{AI_GUEST_DAILY:'30'});
  const a=await guest(), other=await guest();
  const later=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
  const create=title=>api('goals',a.token,{title,deadline:later(110),deadlineType:'flexible',weeklyHours:6});
  const g=await create('读书'), b=await create('跑步');
  await api('goals/'+g.id+'/tasks',a.token,{title:'远期交付',due:g.deadline});
  const state=async()=> (await api('state',a.token)).state.goals.find(x=>x.id===g.id);
  const before=await state();
  await api('account/ai',a.token,{enabled:true,version:a.version,provider:'Test'});
  async function ask(name,params) {
    action=name; args=params;
    return api('journal/reply',a.token,{goalId:g.id,messages:[{role:'user',content:'测试'}]});
  }
  const shift=id=>ask('replan',{operations:[{op:'shift',goalId:id,days:2,allFuture:true}]});
  const decide=(r,accept=true,status=200,token=a.token)=>api('plan/decision',token,{previewId:r.previewId,accept},'POST',status);
  await ask('get_plan',{});
  assert.ok(!requests.at(-1).messages.at(-1).content.includes(b.id));
  assert.match(requests.at(-1).messages.at(-1).content,/远期交付/);
  assert.ok(!(await shift(b.id)).previewId);
  assert.ok(!(await ask('replan',{operations:[{op:'drop',taskId:b.tasks[0].id}]})).previewId);
  assert.ok(!(await ask('replan',{operations:[{op:'shift',goalId:g.id,days:2}]})).previewId);
  const expired=await shift(g.id);
  execFileSync(process.execPath,['--experimental-sqlite','--no-warnings','-e',
    "new (require('node:sqlite').DatabaseSync)(process.argv[1]).exec('UPDATE plan_changes SET created=0')",env.DB_FILE]);
  await decide(expired,true,409);
  const rejected=await shift(g.id);
  assert.match(rejected.reply,/远期交付/);
  assert.match(requests.at(-1).messages.at(-1).content,/远期交付/);
  await decide(rejected,false);
  await decide(rejected,true,409);
  const preview=await shift(g.id);
  assert.deepEqual(await state(),before);
  await decide(preview,true,409,other.token);
  await decide(preview);
  await decide(preview,true,409);
  const first=await state();
  assert.ok(first.adjustments[0].baseline);
  assert.equal(first.deadline,later(112));
  assert.equal(first.milestones.at(-1).end,first.deadline);
  assert.equal(first.tasks.length,before.tasks.length);
  await decide(await ask('update_goal',{id:g.id,weeklyHours:3}));
  assert.equal((await state()).weeklyHours,3);
  await decide(await ask('undo_plan',{}));
  assert.deepEqual(await state(),first);
  await decide(await ask('undo_plan',{}));
  assert.deepEqual(await state(),before);
  const stale=await shift(g.id);
  await api('goals/'+g.id+'/tasks/'+before.tasks[0].id,a.token,{title:'手动更新'},'PATCH');
  await decide(stale,true,409);
  assert.equal((await state()).tasks[0].title,'手动更新');
  await decide(await shift(g.id));
  await api('goals/'+g.id+'/tasks/'+before.tasks[0].id,a.token,{status:'done'},'PATCH');
  await assert.rejects(ask('undo_plan',{}),/计划已有变化/);
});

test('long plans roll forward once, preserving dropped tasks and the deadline', t => {
  const dir=mkdtempSync(join(tmpdir(),'wayfinder-roll-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  execFileSync(process.execPath,['--experimental-strip-types','--experimental-sqlite','--no-warnings','--input-type=module','-e',`
    import assert from 'node:assert/strict';
    import {today,addDays} from './src/lib/date.ts';
    import {db,save,withUser} from './server/db.ts';
    import {createUser} from './server/store/accounts.ts';
    import {planGoal,rollPlans} from './server/ai/goal.ts';
    const id=createUser().id, at=addDays(today(),130);
    await withUser(id,async()=>{
      const g=await planGoal({title:'备考英语',deadline:addDays(today(),315)},db().profile,async()=>null);
      db().goals.push(g);
      assert.ok(!g.tasks.some(t=>t.due>=at));
      assert.ok(rollPlans(at));
      const next=g.tasks.filter(t=>t.due>=at);
      assert.ok(next.length>=3);
      next[0].rescheduled=true;
      save();
    });
    withUser(id,()=>{
      const g=db().goals[0];
      assert.equal(rollPlans(at),false);
      assert.ok(rollPlans(addDays(at,7)));
      assert.ok(rollPlans(addDays(g.deadline,-3)));
      assert.equal(g.plannedThrough,g.deadline);
      assert.ok(g.tasks.every(t=>t.due<=g.deadline));
      assert.ok(g.tasks.some(t=>t.rescheduled));
    });
  `],{env:{PATH:process.env.PATH,LUSHU_TEST:'1',DB_FILE:join(dir,'roll.db'),DATA_FILE:join(dir,'roll.json')}});
});

test('diagnostic adjustment checks task changes and supports undo through chat',async t=>{
  const {api,guest}=await reviewModel(t,req=>req.messages.at(-1).role==='tool' ? {content:'撤销'} :
    {content:null,tool_calls:[{id:'undo',type:'function',function:{name:'undo_plan',arguments:'{}'}}]});
  const {token,version}=await guest();
  const deadline=new Date(Date.now()+90*86400000).toISOString().slice(0,10);
  const g=await api('goals',token,{title:'写作',deadline,deadlineType:'flexible',weeklyHours:6});
  const path='goals/'+g.id;
  const first=await api(path+'/diagnose',token,{});
  await api(path+'/tasks/'+g.tasks[0].id,token,{status:'done'},'PATCH');
  const resolve=(adj,accept,status=200)=>api(path+'/adjustments/'+adj.id,token,{accept},'POST',status);
  await resolve(first,true,409);
  await resolve(first,false);
  const adj=await api(path+'/diagnose',token,{});
  assert.ok(adj.proposal.changes.length);
  await resolve(adj,true);
  await api('account/ai',token,{enabled:true,version,provider:'Test'});
  const {previewId}=await api('journal/reply',token,{goalId:g.id,messages:[{role:'user',content:'撤销'}]});
  assert.ok(previewId);
  await api('plan/decision',token,{previewId,accept:true});
  const restored=(await api('state',token)).state.goals[0];
  assert.equal(restored.deadline,deadline);
  assert.equal(restored.tasks[0].status,'done');
});

test('streaming agent joins tool fragments, hides reasoning, and saves only final text',async t=>{
  let interrupt=false;
  const {base,guest,api,requests}=await reviewModel(t,req=>res=>{
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    const send=(delta,finish_reason=null)=>res.write('data: '+JSON.stringify({choices:[{delta,finish_reason}]})+'\r\n\r\n');
    if (req.messages.at(-1).role==='user') {
      send({reasoning_content:'内部推理',tool_calls:[{index:0,id:'t',function:{name:'get_',arguments:'{'}}]});
      if (interrupt) return res.end();
      send({tool_calls:[{index:0,function:{name:'progress',arguments:'}'}}]},'tool_calls');
    } else {
      send({content:'执行'});
      send({content:'情况🌱'},'stop');
    }
    res.end('data: {"choices":[],"usage":{"total_tokens":7}}\n\ndata: [DONE]\n\n');
  });
  const {token,version}=await guest();
  await api('account/ai',token,{enabled:true,version,provider:'Test'});
  async function ask() {
    const res=await fetch(base+'/api/journal/reply',{method:'POST',headers:{Accept:'application/x-ndjson',Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({messages:[{role:'user',content:'进度'}]})});
    assert.equal(res.headers.get('x-accel-buffering'),'no');
    const text=await res.text();
    assert.ok(!text.includes('内部推理'));
    return text.trim().split('\n').map(l=>JSON.parse(l));
  }
  const events=await ask();
  assert.ok(requests.every(r=>r.stream && r.stream_options.include_usage));
  assert.ok(events.some(e=>e.type==='status' && e.text.includes('分析执行效果')));
  assert.deepEqual(events.filter(e=>e.type==='delta').map(e=>e.text),['执行','情况🌱']);
  assert.deepEqual(events.at(-1),{type:'done',reply:'执行情况🌱'});
  assert.equal((await api('review/opening',token)).messages.at(-1).content,'执行情况🌱');
  interrupt=true;
  assert.equal((await ask()).at(-1).type,'error');
  assert.equal(requests.length,3);
});

test('memory tools require explicit instruction, recall older matches and honor permission changes',async t=>{
  let name='remember_fact',args={};
  const {api,guest,requests}=await reviewModel(t,req=>req.messages.at(-1).role==='tool'?{content:'回复'}:
    {content:null,tool_calls:[{id:'m',type:'function',function:{name,arguments:JSON.stringify(args)}}]},{AI_GUEST_DAILY:'20'});
  const {token,version}=await guest();
  await api('account/ai',token,{enabled:true,version,provider:'Test'});
  const ask=content=>api('journal/reply',token,{messages:[{role:'user',content}]});
  await ask('随便聊聊');
  assert.equal((await api('state',token)).state.memory.length,0);
  await ask('记住：游泳只去南门');
  await ask('记住：游泳只去南门');
  assert.equal(requests.length,2);
  const list=(await api('state',token)).state.memory;
  assert.equal(list.length,1);
  for(let i=0;i<22;i++) await api('memory',token,{content:'无关事项'+i});
  await api('journal',token,{date:'2026-01-01',keepMemories:['游泳要带水杯']});
  name='search_memory';args={query:'游泳'};
  await ask('游泳安排');
  assert.match(requests.at(-2).messages[0].content,/南门/);
  assert.match(requests.at(-1).messages.at(-1).content,/水杯/);
  await api('profile',token,{permissions:{useJournal:false}},'PUT');
  await api('memory/'+list[0].id,token,{aiUsable:false},'PATCH');
  await ask('游泳安排');
  assert.doesNotMatch(JSON.stringify(requests.slice(-2)),/南门|水杯/);
  await api('memory/'+list[0].id,token,undefined,'DELETE');
  assert.equal((await api('state',token)).state.memory.length,23);
});

test('proactive preview respects opt-out and dismissal without changing the goal or using the cloud',async t=>{
  // 在测试服务内将当前小时设为中午，不依赖 CI 运行时段。
  const offset=new Date().getUTCHours()-12;
  const TZ='Etc/GMT'+(offset>0?'+':'')+offset;
  const {api,guest,requests}=await reviewModel(t,()=>null,{TZ});
  const {token,version}=await guest();
  const day=n=>new Date(Date.now()-offset*3600000+n*86400000).toISOString().slice(0,10);
  await api('profile',token,{permissions:{proactive:false}},'PUT');
  const g=await api('goals',token,{title:'学习',deadline:day(90),weeklyHours:6});
  for(let i=1;i<=4;i++) await api('goals/'+g.id+'/tasks',token,{title:'练习'+i,due:day(-i),estimateHours:2});
  const state=async()=>(await api('state',token)).state;
  const before=(await state()).goals;
  await api('account/ai',token,{enabled:true,version,provider:'Test'});
  const scan=async()=>(await api('insights/scan',token,{})).insights;
  await api('profile',token,{permissions:{proactive:true}},'PUT');
  const item=(await state()).insights.find(i=>i.action?.targetId===g.id && i.status==='new');
  assert.ok(item.evidence.some(line=>line.includes('试排预览')));
  assert.equal((await scan()).length,0);
  assert.deepEqual((await state()).goals,before);
  await api('insights/'+item.id,token,{status:'dismissed'},'PATCH');
  assert.equal((await scan()).length,0);
  await api('profile',token,{permissions:{proactive:false}},'PUT');
  assert.equal((await scan()).length,0);
  assert.equal(requests.length,0);
  await api('account/ai',token,{enabled:false,version,provider:'Test'});
  const adj=await api('goals/'+g.id+'/diagnose',token,{});
  const applied=await api('goals/'+g.id+'/adjustments/'+adj.id,token,{accept:true});
  assert.equal(applied.adjustments[0].baseline.due,4);
  const {weekStart}=await import('../src/lib/date.ts');
  const hours={};
  for (const task of applied.tasks.filter(t=>!t.rescheduled)) {
    const week=weekStart(task.due);
    hours[week]=(hours[week]||0)+task.estimateHours;
    assert.ok(task.due<=applied.deadline);
  }
  assert.ok(Object.values(hours).every(h=>h<=applied.weeklyHours));
});

test('feedback waits for a full week then adapts strategy to measured outcomes',async()=>{
  const {feedback}=await import('../server/ai/feedback.ts');
  const g={weeklyHours:6,adjustments:[{status:'accepted',diagnosis:{cause:'no_time'},baseline:{endExclusive:'2026-01-01',due:4,done:1,rate:25}}],
    tasks:[1,2,3,4].map(i=>({due:'2026-01-0'+i,status:'todo',estimateHours:2}))};
  assert.equal(feedback(g,'2026-01-07').delta,null);
  assert.equal(feedback(g,'2026-01-08').strategy,'split');
  for(const t of g.tasks) t.status='done';
  const improved=feedback(g,'2026-01-08');
  assert.equal(improved.delta,75);
  assert.equal(improved.strategy,'keep');
  g.tasks[0].rescheduled=g.tasks[1].rescheduled=true;
  assert.equal(feedback(g,'2026-01-08').delta,null);
});

test('mini program assembles partial unicode frames and receives the final preview once',async()=>{
  let success,feed;
  const module={exports:{}};
  const wx={getStorageSync:()=> 'session',canIUse:()=>true,request:opts=>{
    assert.equal(opts.enableChunked,true);
    success=opts.success;
    return {onChunkReceived:fn=>{feed=fn}};
  }};
  new vm.Script(readFileSync('miniprogram/utils/api.js','utf8')).runInNewContext({wx,module});
  const seen=[];
  const reply=module.exports.request('/journal/reply',{body:{},progress:s=>seen.push(s)});
  const data='{"type":"status","text":"start"}\n{"type":"delta","text":"\\u8def"}\n{"type":"delta","text":"\\u4e66"}\n{"type":"done","reply":"ok","previewId":"abc"}\n';
  for (const byte of Buffer.from(data)) feed({data:Uint8Array.of(byte).buffer});
  success({statusCode:200});
  assert.deepEqual(seen,['start','路','路书']);
  assert.equal((await reply).previewId,'abc');
});

test('explicit memory works without a provider and is isolated by account',async t=>{
  const {api,guest}=await start(t);
  const user=await guest(),other=await guest();
  const r=await api('journal/reply',user.token,{messages:[{role:'user',content:'记住：周末想休息'}]});
  assert.match(r.reply,/已记住/);
  assert.equal((await api('state',user.token)).state.memory[0].content,'周末想休息');
  assert.equal((await api('state',other.token)).state.memory.length,0);
});

test('local schedule wakes twice and only catches up inside the active window',async()=>{
  const {nextRun,due,dailyLimit}=await import('../server/ai/schedule.ts');
  const clock=(day,hour,minute=0)=>new Date(2026,11,day,hour,minute);
  for (const [at,next] of [[clock(20,7,59),clock(20,8)],[clock(20,8),clock(20,21)],
      [clock(20,20,59),clock(20,21)],[clock(20,21),clock(21,8)],[clock(31,23),clock(32,8)]]) {
    assert.equal(+nextRun(at),+next);
  }
  assert.deepEqual([0,7,8,20,21,22,23].map(h=>dailyLimit(clock(20,h))),[0,0,1,1,2,0,0]);
  assert.equal(due(undefined,clock(20,7)),false);
  assert.equal(due(clock(20,8).toISOString(),clock(20,15)),false);
  assert.equal(due(clock(20,8).toISOString(),clock(20,21)),true);
  assert.equal(due(undefined,clock(20,22)),false);
  assert.equal(due(clock(20,21).toISOString(),clock(21,9)),true);
});

test('quiet hours, persisted daily limits, weekly catch-up and dismissal cooldown', async t=>{
  const dir=mkdtempSync(join(tmpdir(),'wayfinder-schedule-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  execFileSync(process.execPath,['--experimental-strip-types','--experimental-sqlite','--no-warnings','--input-type=module','-e',`
    import assert from 'node:assert/strict';
    import {db,save,withUser} from './server/db.ts';
    import {createUser} from './server/store/accounts.ts';
    import {scan,catchUp} from './server/ai/agent.ts';
    import {scheduledFindings} from './server/ai/schedule.ts';
    const id=createUser().id;
    const time=(d,h)=>new Date(2026,11,d,h);
    const task=(due,hours)=>({id:due,title:'练习',due,status:'todo',estimateHours:hours});
    const goal={id:'g',title:'学习',weeklyHours:3,createdAt:'2026-12-19',deadline:'2027-01-15',status:'active',
      milestones:[],adjustments:[],tasks:[task('2026-12-20',4),task('2026-12-21',5)]};
    withUser(createUser().id,()=>{
      db().goals=[{...goal,tasks:[task('2026-12-19',1)]}];
      assert.equal(scan(time(20,8))[0].key,'schedule:load');
      assert.equal(scan(time(20,21))[0].key,'nudge:journal');
      assert.equal(scan(time(21,8)).length,0);
      assert.equal(scan(time(21,21)).length,0);
      db().goals[0].tasks[0].status='done';
      scan(time(21,21));
      assert.ok(!db().insights.some(i=>i.status==='new'));
    });
    withUser(id,()=>{
      assert.deepEqual(scan(time(20,8)),[]);
      db().goals=[goal];
      assert.equal(scan(time(20,7)).length,0);
      const morning=catchUp(time(20,8));
      assert.equal(morning.length,1);
      assert.equal(morning[0].key,'schedule:load');
      save();
    });
    withUser(id,()=>{
      const s=db(), last=s.meta.lastScan;
      assert.deepEqual(catchUp(time(20,13)),[]);
      assert.equal(s.meta.lastScan,last);
      s.insights[0].status='dismissed';
      assert.equal(scan(time(20,16)).length,0);
      const evening=catchUp(time(20,21));
      assert.equal(evening.length,1);
      assert.equal(evening[0].key,'weekly:g');
      assert.match(evening[0].body,/5 小时/);
      assert.equal(scan(time(20,21)).length,0);
      assert.equal(s.insights.length,2);
      assert.equal(scan(time(20,22)).length,0);
      assert.ok(scheduledFindings(s,time(21,8)).some(f=>f.key==='weekly:g'));
      assert.ok(scheduledFindings(s,time(20,21)).some(f=>f.key==='nudge:journal'));
      s.journals=[{date:'2026-12-20'}];
      assert.ok(!scheduledFindings(s,time(20,21)).some(f=>f.key==='nudge:journal'));
      s.goals=[];
      s.habits=[{id:'h',title:'阅读',logs:Array.from({length:5},(_,i)=>({date:'2026-12-'+(10+i),done:false}))}];
      const habit=scan(time(21,10))[0];
      habit.status='dismissed';
      habit.updatedAt=time(21,10).toISOString();
      assert.equal(scan(time(28,9)).length,0);
      assert.equal(scan(time(28,10)).length,1);
      s.profile.permissions.proactive=false;
      assert.deepEqual(scan(time(29,8)),[]);
      assert.ok(!s.insights.some(i=>i.status==='new'));
    });
  `],{env:{PATH:process.env.PATH,LUSHU_TEST:'1',DB_FILE:join(dir,'schedule.db'),DATA_FILE:join(dir,'schedule.json')}});
});

test('password registration upgrades only a consenting guest and keeps the first plan', async t => {
  const {api,guest} = await start(t, {ADMIN_USERNAME:'operator', ADMIN_PASSWORD:'test-admin-pass'});
  const register = 'auth/password/register';
  const creds = {username:'First_User',password:'correct-test-password'};
  await api(register,null,creds,'POST',401);
  const fresh = await api('auth/anonymous',null,{});
  await api(register,fresh.token,creds,'POST',403);
  const a = await guest(), old = await guest(a.deviceId);
  const info = await api('account',a.token);
  assert.equal(info.passwordRegistration,true);
  assert.equal(info.smsAvailable,false);
  assert.equal(info.aiDecided,false);
  await api('account/ai',a.token,{enabled:false,version:a.version});
  assert.equal((await api('account',a.token)).aiDecided,true);
  const deadline = new Date(Date.now()+28*86400000).toISOString().slice(0,10);
  const goal = await api('goals',a.token,{title:'练习写作',deadline});
  assert.equal(goal.generationSource,'rules');
  await api(register,a.token,{...creds,password:'short'},'POST',400);
  await api(register,a.token,{...creds,username:'operator'},'POST',409);
  const account = await api(register,a.token,creds);
  assert.equal(account.userId,a.userId);
  for (const x of [a,old]) await api('account',x.token,null,'GET',401);
  const user = await api('account',account.token);
  assert.equal(user.role,'user');
  assert.equal(user.loggedIn,true);
  assert.equal(user.aiConsent,false);
  assert.equal(user.aiDecided,true);
  await api(register,account.token,{...creds,username:'another'},'POST',403);
  const other = await guest(a.deviceId);
  assert.notEqual(other.userId,a.userId);
  await api(register,other.token,{...creds,username:'first_user'},'POST',409);
  await api('auth/logout',account.token,{});
  await api('auth/password/login',null,{...creds,password:'wrong-password'},'POST',401);
  const login = await api('auth/password/login',null,creds);
  const saved = (await api('state',login.token)).state.goals[0];
  assert.equal(saved.id,goal.id);
  assert.equal(saved.generationSource,'rules');
  await api('account',login.token,null,'DELETE');
  await api('auth/password/login',null,creds,'POST',401);
});

test('first goal uses the single guest AI call after explicit opt-in', async t => {
  let calls = 0;
  const model = createServer((req,res) => {
    calls++;
    const plan = {feasibility:{score:70}, milestones:[{title:'写作训练',weekly:[{title:'写一篇文章',weekday:3,estimateHours:1}]}]};
    res.writeHead(200, {'Content-Type':'application/json'});
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(plan)}}]}));
  });
  model.listen(0,'127.0.0.1');
  await once(model,'listening');
  t.after(()=>model.close());
  const {api,guest} = await start(t, {NODE_ENV:'development',AUTH_REQUIRED:'1',LLM_API_KEY:'mock',LLM_PROVIDER:'Test',
    LLM_BASE_URL:'http://127.0.0.1:'+model.address().port, AI_GUEST_DAILY:'1'});
  const a = await guest();
  const consent = await api('account/ai',a.token,{enabled:true,version:a.version,provider:'Test'});
  assert.ok(consent.aiDecided && consent.enabled);
  await api('goals/suggestions?reservePlan=1',a.token);
  assert.equal(calls,0);
  const deadline = new Date(Date.now()+35*86400000).toISOString().slice(0,10);
  const goal = await api('goals',a.token,{title:'练习写作',deadline});
  assert.equal(calls,1);
  assert.equal(goal.generationSource,'ai');
  assert.equal(goal.milestones[0].title,'写作训练');
  assert.equal((await api('account',a.token)).aiRemaining,0);
});

test('phase 1 fixes: no fabricated profile, valid short-horizon milestones, task deadline guard, reset clears chat drafts, password change', async t => {
  const {api,guest} = await start(t);
  const a = await guest();

  // 1. 默认画像不虚构年龄与工龄
  const initial = (await api('state', a.token)).state;
  assert.equal(initial.profile.age, 0);
  assert.equal(initial.profile.yearsExp, 0);

  // 2. 7 天和 14 天短期目标阶段日期严格递增且不超截止日
  for (const offset of [7, 14]) {
    const deadline = new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
    const g = await api('goals', a.token, { title: `短期任务${offset}天`, deadline, deadlineType: 'fixed', weeklyHours: 4 });
    assert.ok(g.milestones.length >= 1);
    for (let i = 0; i < g.milestones.length; i++) {
      const m = g.milestones[i];
      assert.ok(m.start <= m.end, `milestone ${i} inverted: ${m.start} > ${m.end}`);
      assert.ok(m.end <= deadline, `milestone ${i} past deadline: ${m.end} > ${deadline}`);
      if (i > 0) assert.ok(m.start >= g.milestones[i - 1].end, `milestone ${i} overlaps backwards`);
    }
    for (const task of g.tasks) {
      assert.ok(task.due <= deadline, `task due past deadline: ${task.due} > ${deadline}`);
    }
    // 3. 固定截止日目标拒绝新增或改期至截止日之后的任务
    const pastDeadline = new Date(Date.now() + (offset + 5) * 86400000).toISOString().slice(0, 10);
    await api(`goals/${g.id}/tasks`, a.token, { title: '越界任务', due: pastDeadline }, 'POST', 400);
    await api(`goals/${g.id}/tasks/${g.tasks[0].id}`, a.token, { due: pastDeadline }, 'PATCH', 400);
  }

  // 4. 清空所有数据必须同步清空 chat_drafts
  const todayStr = new Date().toISOString().slice(0, 10);
  await api('journal/reply', a.token, { messages: [{ role: 'user', content: '今天整理了书房' }], date: todayStr }, 'POST', 503);
  const beforeReset = await api(`review/opening?date=${todayStr}`, a.token);
  assert.ok(Array.isArray(beforeReset.messages) && beforeReset.messages.length >= 1);
  await api('reset', a.token, {});
  const afterReset = await api(`review/opening?date=${todayStr}`, a.token);
  assert.equal(afterReset.messages, undefined);

  // 5. 修改密码校验旧密码、吊销旧会话并允许新密码登录
  const reg = await api('auth/password/register', a.token, { username: 'phase1_user', password: 'old-password-123' });
  await api('auth/password/change', reg.token, { currentPassword: 'wrong-password', newPassword: 'new-password-456' }, 'POST', 401);
  const changed = await api('auth/password/change', reg.token, { currentPassword: 'old-password-123', newPassword: 'new-password-456' });
  assert.equal(changed.ok, true);
  await api('account', reg.token, null, 'GET', 401);
  await api('account', changed.token);
  await api('auth/password/login', null, { username: 'phase1_user', password: 'old-password-123' }, 'POST', 401);
  const relogin = await api('auth/password/login', null, { username: 'phase1_user', password: 'new-password-456' });
  assert.ok(relogin.token);
});

test('phase 2 workflows: goal preview/confirm, full goal/task edit & delete, regenerate, draft clear and journal edit', async t => {
  const {api,guest} = await start(t);
  const a = await guest();
  const deadline = new Date(Date.now() + 28 * 86400000).toISOString().slice(0, 10);

  // 1. 预览不落库，确认后按编辑后的任务落库
  const preview = await api('goals/preview', a.token, { title: '准备面试', deadline, deadlineType: 'flexible', weeklyHours: 6 });
  assert.ok(preview.tasks.length >= 2);
  assert.equal((await api('state', a.token)).state.goals.length, 0);
  const trimmed = { ...preview, tasks: preview.tasks.slice(0, 2) };
  const confirmed = await api('goals/confirm', a.token, trimmed);
  assert.equal(confirmed.tasks.length, 2);
  assert.equal((await api('state', a.token)).state.goals.length, 1);

  // 2. 编辑目标与单条任务 + 删除单条任务 + 重新生成保留已完成任务
  const newDeadline = new Date(Date.now() + 42 * 86400000).toISOString().slice(0, 10);
  const updatedGoal = await api(`goals/${confirmed.id}`, a.token, { title: '拿下理想 Offer', why: '职业跃迁', deadline: newDeadline, weeklyHours: 8 }, 'PATCH');
  assert.equal(updatedGoal.title, '拿下理想 Offer');
  assert.equal(updatedGoal.weeklyHours, 8);
  const firstTask = updatedGoal.tasks[0];
  const secondTask = updatedGoal.tasks[1];
  await api(`goals/${confirmed.id}/tasks/${firstTask.id}`, a.token, { title: '打磨简历 v2', estimateHours: 1.5, status: 'done' }, 'PATCH');
  const afterDel = await api(`goals/${confirmed.id}/tasks/${secondTask.id}`, a.token, null, 'DELETE');
  assert.equal(afterDel.tasks.length, 1);
  const regen = await api(`goals/${confirmed.id}/regenerate`, a.token, {});
  assert.ok(regen.tasks.some((x) => x.title === '打磨简历 v2' && x.status === 'done'));
  assert.ok(regen.tasks.length > 1);

  // 3. 清空当日对话草稿 + 编辑历史日记
  const todayStr = new Date().toISOString().slice(0, 10);
  await api('journal/reply', a.token, { messages: [{ role: 'user', content: '随便聊聊' }], date: todayStr }, 'POST', 503);
  await api(`journal/draft?date=${todayStr}`, a.token, null, 'DELETE');
  assert.equal((await api(`review/opening?date=${todayStr}`, a.token)).messages, undefined);
  const saved = await api('journal', a.token, { date: todayStr, messages: [{ role: 'user', content: '今天学习了' }], summary: '初版摘要', mood: 3, stress: 2 });
  const patched = await api(`journal/${saved.entry.id}`, a.token, { summary: '修订后的复盘摘要', mood: 5 }, 'PATCH');
  assert.equal(patched.summary, '修订后的复盘摘要');
  assert.equal(patched.mood, 5);
});

test('bilingual i18n: English Accept-Language localizes errors, fallback plans, opening greeting and legal docs', async t => {
  const { base, guest } = await start(t);
  const a = await guest();
  const enHeaders = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + a.token, 'Accept-Language': 'en-US,en;q=0.9', 'X-Timezone': 'America/New_York' };

  // 1. 英文错误提示
  const badRes = await fetch(base + '/api/goals', { method: 'POST', headers: enHeaders, body: JSON.stringify({ title: '' }) });
  assert.equal(badRes.status, 400);
  const badJson = await badRes.json();
  assert.equal(badJson.error, 'Please enter a goal.');

  // 2. 英文规则兜底计划
  const deadline = new Date(Date.now() + 28 * 86400000).toISOString().slice(0, 10);
  const planRes = await fetch(base + '/api/goals/preview', { method: 'POST', headers: enHeaders, body: JSON.stringify({ title: 'Run a 10K race', deadline, weeklyHours: 5 }) });
  assert.equal(planRes.status, 200);
  const plan = await planRes.json();
  assert.equal(plan.milestones[0].title, 'Foundation & Setup');

  // 3. 英文复盘开场
  const openRes = await fetch(base + '/api/review/opening', { headers: enHeaders });
  assert.equal(openRes.status, 200);
  const open = await openRes.json();
  assert.equal(open.greeting, 'How did today go?');

  // 4. 英文隐私政策与用户协议
  const privRes = await fetch(base + '/legal/privacy-en.html');
  assert.equal(privRes.status, 200);
  assert.match(await privRes.text(), /Wayfinder · Privacy Policy/);
  const termsRes = await fetch(base + '/legal/terms-en.html');
  assert.equal(termsRes.status, 200);
  assert.match(await termsRes.text(), /Wayfinder · Terms of Service/);
});

test('backfill keeps its date and daily archives append without replay', async t => {
  const {api,guest} = await start(t);
  const {token} = await guest();
  const {today} = await api('state',token);
  const {addDays} = await import('../src/lib/date.ts');
  const date = addDays(today,-1);
  const g = await api('goals',token,{title:'考试',deadline:addDays(today,21)});
  const path = 'goals/'+g.id+'/tasks/'+g.tasks[0].id;
  const done = await api(path,token,{date,status:'done'},'PATCH');
  assert.equal(done.tasks[0].doneAt,date);
  await api(path,token,{date:today,status:'todo'},'PATCH',409);
  for (const content of ['听力','阅读','阅读']) {
    await api('journal',token,{date,summary:content,messages:[{role:'user',content}]});
  }
  const [entry] = (await api('state',token)).state.journals;
  assert.deepEqual(entry.messages.map(x=>x.content),['听力','阅读']);
  assert.equal(entry.summary,'听力\n阅读');
});

test('plan confirmation, shortening, atomic replacement and undo', async t => {
  const {api,guest}=await start(t);
  const {token}=await guest();
  const {today}=await api('state',token);
  const {addDays}=await import('../src/lib/date.ts');
  const g=await api('goals/preview',token,{title:'雅思考试',deadline:addDays(today,84),deadlineType:'fixed',weeklyHours:6});
  await api('goals/confirm',token,{...g,tasks:[]},'POST',400);
  const saved=await api('goals/confirm',token,g);
  assert.equal((await api('goals/confirm',token,g)).id,saved.id);
  const path='goals/'+saved.id;
  const deadline=addDays(today,7);
  await api(path,token,{deadline},'PATCH',409);
  const preview=await api(path+'/edit-preview',token,{deadline,regenerate:true});
  const current=async()=> (await api('state',token)).state.goals[0];
  assert.equal((await current()).deadline,g.deadline);
  const accept=p=>api('plan/decision',token,{previewId:p.previewId,accept:true});
  await accept(preview);
  assert.ok((await current()).tasks.every(t=>t.due<=deadline));
  assert.equal((await api(path+'/history',token)).length,1);
  await accept(await api(path+'/undo-preview',token,{}));
  assert.equal((await current()).deadline,g.deadline);
});

test('first action keeps total effort and rejects repeated split',async t=>{
  const {api,guest}=await start(t);
  const {token}=await guest();
  const {today}=await api('state',token);
  const {addDays}=await import('../src/lib/date.ts');
  const g=await api('goals',token,{title:'考试',deadline:addDays(today,30),weeklyHours:6});
  const task=g.tasks.find(x=>x.estimateHours>=0.5);
  const path='goals/'+g.id+'/tasks/'+task.id+'/split';
  const hours=task.estimateHours;
  const next=await api(path,token,{hours});
  assert.equal(next.tasks[0].due,today);
  assert.equal(next.tasks.find(x=>x.id===task.id).estimateHours+next.tasks[0].estimateHours,hours);
  await api(path,token,{hours},'POST',409);
});

test('availability, vacation, outcome history and weekday habits',async t=>{
  const {api,guest}=await start(t);
  const {token}=await guest();
  const {today}=await api('state',token);
  const {addDays,diffDays,weekStart}=await import('../src/lib/date.ts');
  const awayUntil=addDays(today,7);
  await api('profile',token,{availableDays:[]},'PUT',400);
  await api('profile',token,{availableDays:[6,7],awayUntil},'PUT');
  const g=await api('goals',token,{title:'考试',deadline:addDays(today,45),weeklyHours:6});
  assert.ok(g.tasks.length && g.tasks.every(x=>x.due>awayUntil && diffDays(x.due,weekStart(x.due))>=5));
  for(const value of ['6','6.5','6.5']) await api('goals/'+g.id+'/results',token,{baseline:'5',targetResult:'7',value});
  const saved=(await api('state',token)).state.goals[0];
  assert.deepEqual(saved.results.map(r=>r.value),['6.5','6']);
  await api('habits',token,{title:'朗读',goalId:g.id,weekdays:[1]});
  assert.equal((await api('review/opening?date='+weekStart(today),token)).habits.length,1);
  assert.equal((await api('review/opening?date='+addDays(weekStart(today),1),token)).habits.length,0);
});

test('personal recovery requires current password, rotates and consumes the code and revokes sessions',async t=>{
  const {api,guest}=await start(t);
  const a=await guest(), b=await guest();
  const username='recover_test', password='example-only-1', next='example-only-2';
  const {token}=await api('auth/password/register',a.token,{username,password});
  const path='auth/password/recovery-code';
  await api(path,token,{password:next},'POST',400);
  const old=await api(path,token,{password});
  const {code}=await api(path,token,{password});
  const reset=(code,status)=>api('auth/password/recover',b.token,{username,password:next,code},'POST',status);
  await reset(old.code,400);
  await reset(code,200);
  await reset(code,400);
  await api('state',token,null,'GET',401);
  await api('auth/password/login',null,{username,password},'POST',401);
  assert.ok((await api('auth/password/login',null,{username,password:next})).token);
});

test('goal conversations never overwrite general review drafts',async t=>{
  const {api,guest}=await start(t);
  const {token}=await guest();
  const {today}=await api('state',token);
  const {addDays}=await import('../src/lib/date.ts');
  const g=await api('goals',token,{title:'考试',deadline:addDays(today,30)});
  const send=(content,goalId)=>api('journal/reply',token,{goalId,date:today,messages:[{role:'user',content}]},'POST',503);
  await send('日常记录');
  await send('调整计划',g.id);
  const open=async(suffix='')=>(await api('review/opening?date='+today+suffix,token)).messages;
  const scope='&goalId='+g.id;
  assert.equal((await open(scope))[0].content,'调整计划');
  await api('journal/draft?date='+today+scope,token,null,'DELETE');
  assert.deepEqual(await open(scope),[]);
  assert.equal((await open())[0].content,'日常记录');
});

test('mini today shows overdue before future work and filters off-day habits',()=>{
  const goal=(id,due)=>({id,status:'active',title:id,deadline:'2027-01-20',
    tasks:[{id:'t'+id,goalId:id,title:'任务',status:'todo',estimateHours:2,due}]});
  const state={goals:[goal('future','2027-01-12'),goal('late','2026-12-24')],
    profile:{},insights:[],journals:[],habits:[{id:'h',title:'习惯',weekdays:[7],logs:[]}]};
  let page;
  const getApp=()=>({globalData:{today:'2026-12-28',state,llm:{}}});
  function load(path) {
    const module={exports:{}};
    vm.runInNewContext(readFileSync(path,'utf8'),{module,getApp,Page:x=>page=x,
      require:name=>load('miniprogram/utils/'+name.split('/').pop()+'.js')});
    return module.exports;
  }
  load('miniprogram/pages/today/today.js');
  page.setData=x=>Object.assign(page.data,x);
  page.render();
  assert.equal(page.data.vm.focus.id,'late');
  assert.ok(page.data.vm.canSplit);
  assert.equal(page.data.vm.habits.length,0);
  state.goals.pop();
  page.render();
  assert.equal(page.data.vm.focus.id,'future');
  assert.equal(page.data.vm.next.due,'2027-01-12');
});

test('email register preserves guest data, supports password/code login, password reset and phone binding', async t => {
  const {api,guest} = await start(t,{NODE_ENV:'development'});
  const g = await guest();
  await api('profile',g.token,{name:'Alice',weeklyHours:6},'PUT');

  // 1. Send email code & register with password (upgrades guest)
  const sent = await api('auth/email/send',g.token,{email:'Alice@Example.com',purpose:'login'});
  assert.match(sent.devCode,/^\d{6}$/);
  const reg = await api('auth/email/register',g.token,{email:'alice@example.com',code:sent.devCode,password:'Secret1234'});
  assert.equal(reg.claimed,true);
  assert.equal((await api('state',reg.token)).state.profile.name,'Alice');
  // Duplicate registration rejected
  const sentDup = await api('auth/email/send',reg.token,{email:'alice@example.com',purpose:'login'},'POST',429);
  assert.ok(sentDup.error);

  // 2. Password login with email identifier
  const pwLogin = await api('auth/password/login',null,{identifier:'ALICE@example.com',password:'Secret1234'});
  assert.equal(pwLogin.userId,reg.userId);
  const acc = await api('account',pwLogin.token);
  assert.equal(acc.hasPassword,true);
  assert.equal(acc.identities[0].provider,'email');

  // 3. Reset password via email code (works unauthenticated) & revokes old sessions
  const resetSend = await api('auth/email/send',null,{email:'alice@example.com',purpose:'reset_password'});
  assert.match(resetSend.devCode,/^\d{6}$/);
  await api('auth/password/reset',null,{target:'alice@example.com',code:resetSend.devCode,password:'NewPass5678'});
  await api('state',pwLogin.token,null,'GET',401);
  const relogin = await api('auth/password/login',null,{identifier:'alice@example.com',password:'NewPass5678'});
  assert.ok(relogin.token);

  // 4. Bind phone to logged-in email account
  const bindSend = await api('auth/sms/send',relogin.token,{phone:'13900139000',purpose:'bind'});
  assert.match(bindSend.devCode,/^\d{6}$/);
  await api('account/bind/phone',relogin.token,{phone:'13900139000',code:bindSend.devCode});
  const acc2 = await api('account',relogin.token);
  assert.ok(acc2.identities.some(i=>i.provider==='phone'));
  assert.ok(acc2.identities.some(i=>i.provider==='email'));
});

test('phone register with password and SMS password reset work end-to-end', async t => {
  const {api,guest} = await start(t,{NODE_ENV:'development'});
  const g = await guest();
  const sent = await api('auth/sms/send',g.token,{phone:'13812345678',purpose:'login'});
  assert.match(sent.devCode,/^\d{6}$/);
  const reg = await api('auth/sms/register',g.token,{phone:'13812345678',code:sent.devCode,password:'PhonePass99'});
  assert.equal(reg.claimed,true);
  const pwLogin = await api('auth/password/login',null,{identifier:'13812345678',password:'PhonePass99'});
  assert.equal(pwLogin.userId,reg.userId);
  const resetSend = await api('auth/sms/send',null,{phone:'13812345678',purpose:'reset_password'});
  await api('auth/password/reset',null,{target:'13812345678',code:resetSend.devCode,password:'PhonePass100'});
  await api('auth/password/login',null,{identifier:'13812345678',password:'PhonePass99'},'POST',401);
  assert.ok((await api('auth/password/login',null,{identifier:'13812345678',password:'PhonePass100'})).token);
});

test('Sign in with Apple verifies RS256 JWT, upgrades guest preserving data, and rejects tampered tokens', async t => {
  const {generateKeyPairSync,sign} = await import('node:crypto');
  const {publicKey,privateKey} = generateKeyPairSync('rsa',{modulusLength:2048});
  const pubPem = publicKey.export({type:'spki',format:'pem'}).toString();
  const {api,guest} = await start(t,{APPLE_TEST_PUBLIC_KEY:pubPem,APPLE_CLIENT_ID:'space.lushu.app'});
  const makeJwt = (payload, overrideSig) => {
    const h = Buffer.from(JSON.stringify({alg:'RS256',kid:'test'})).toString('base64url');
    const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = overrideSig ?? sign('RSA-SHA256',Buffer.from(`${h}.${p}`),privateKey).toString('base64url');
    return `${h}.${p}.${sig}`;
  };
  const g = await guest();
  await api('profile',g.token,{name:'GuestBeforeApple',weeklyHours:5},'PUT');
  const claims = {iss:'https://appleid.apple.com',aud:'space.lushu.app',exp:Math.floor(Date.now()/1000)+300,sub:'apple_sub_001',email:'appleuser@privaterelay.appleid.com',email_verified:true};
  // Tampered signature rejected
  await api('auth/apple',g.token,{identityToken:makeJwt(claims,'bad_sig')},'POST',401);
  // Valid token upgrades guest and binds Apple + verified email
  const r1 = await api('auth/apple',g.token,{identityToken:makeJwt(claims),fullName:'Apple User'});
  assert.equal(r1.claimed,true);
  assert.equal((await api('state',r1.token)).state.profile.name,'GuestBeforeApple');
  const acc = await api('account',r1.token);
  assert.ok(acc.identities.some(i=>i.provider==='apple' && i.identifier==='Apple ID'));
  assert.ok(acc.identities.some(i=>i.provider==='email'));
  // Second sign-in returns the same user
  const g2 = await guest();
  const r2 = await api('auth/apple',g2.token,{identityToken:makeJwt(claims)});
  assert.equal(r2.userId,r1.userId);
  assert.equal(r2.created,false);
});
