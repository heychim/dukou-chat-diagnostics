import test from 'node:test';
import assert from 'node:assert/strict';
import {createDiagnostics, guidance, showAlert, report, cacheTotals, hadIssue} from '../index.mjs';

const request = {windowTag:'first', requestId:'test-1', action:'send'};
const failure = {...request, status:'failed', delivery:'saved', context:'excluded', effect:'none', httpStatus:409};
const disconnected = {...request, status:'interrupted', delivery:'sent', reason:'network', operation:'reminder'};
const decide = change => guidance(createDiagnostics().record({...failure, ...change})).decision;
const entry = (name,status) => ({name,status,durationMs:80});
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
}
function memory() {
  const map = new Map();
  return {getItem:key=>map.get(key), setItem:(key,data)=>map.set(key,data), removeItem:key=>map.delete(key)};
}

test('同一个 409 分别允许重述、继续、只补问、查询和重新发送', () => {
  assert.equal(decide({}), 'restate');
  assert.equal(decide({context:'included'}), 'continue');
  assert.equal(decide({context:null}), 'check');
  assert.equal(decide({effect:'reminder'}), 'follow_up');
  assert.equal(decide({status:'interrupted'}), 'check');
  assert.equal(decide({delivery:'not_sent'}), 'send');
  assert.equal(decide({delivery:'not_sent',reason:'login'}), 'review');
  assert.equal(decide({action:'sync'}), 'refresh');
  assert.equal(decide({action:'edit'}), 'check');
  assert.equal(decide({action:'regenerate'}), 'check');
  assert.equal(decide({action:'voice'}), 'review');
});
test('缺少证据和矛盾数据不提示重发', () => {
  assert.equal(guidance({...failure,delivery:'not_sent',steps:[entry('model','completed')]}).decision,'check');
  assert.equal(decide({effect:undefined}), 'check');
  assert.equal(decide({delivery:'not_sent',steps:[entry('model','completed')]}), 'check');
  assert.equal(decide({delivery:'not_sent',steps:[entry('send','failed')]}), 'check');
  assert.equal(decide({steps:[entry('tool','completed')]}), 'follow_up');
  assert.equal(decide({steps:[entry('voice','waiting')]}), 'check');
  assert.equal(decide({status:'completed',steps:[entry('tool','interrupted')]}), 'check');
  assert.equal(decide({status:'failed', effect:'none', steps:[entry('tool','completed'),entry('voice','interrupted')]}), 'check');
});
test('同轮有多项操作时，整轮完成或一项成功不能证明其他操作也完成了', () => {
  for (const effect of ['unknown', 'reminder']) {
    const store=createDiagnostics({lookup:async () => null});
    const mixed={...request, source:'server', status:'completed', effect, operation:'voice',
      steps:[entry('tool','completed'),entry('voice','interrupted')]};
    const record=store.record(mixed);
    assert.equal(record.status,'partial');
    assert.equal(guidance(mixed).decision,'check');
    assert.equal(report(record).decision,'check');
    assert.equal(store.canQuery(record.key),true);
    const final=store.record({...mixed, version:1, effect:'voice',
      steps:[entry('tool','completed'),entry('voice','completed')]});
    assert.equal(final.status,'recovered');
    assert.equal(store.canQuery(record.key),false);
  }
});
test('单项操作只接受与待查步骤匹配的完成回执', async () => {
  const voice={...request, action:'voice', status:'interrupted', steps:[entry('voice','interrupted')]};
  const store=createDiagnostics({lookup:async id=>({...id, status:'completed', effect:'voice'})});
  const pending=store.record(voice);
  assert.equal((await store.query(pending.key)).status,'recovered');
  assert.equal(guidance({...voice, source:'server', status:'completed', effect:'reminder'}).decision,'check');
});
test('同一毫秒达到容量上限时优先保留刚收到的记录', () => {
  const store=createDiagnostics({limit:1});
  store.record({...failure,at:4});
  const latest=store.record({...failure,at:4,requestId:'new'});
  assert.equal(store.get(latest.key),latest);
});
test('记忆异常不抹掉已完成的文字回复，恢复后仍能筛出失败步骤', () => {
  assert.equal(decide({status:'partial',steps:[entry('memory','failed')]}), 'continue');
  const record=createDiagnostics().record({...request,status:'completed',steps:[entry('model','failed'),entry('model','completed')]});
  assert.ok(hadIssue(record));
  assert.equal(showAlert(record), false);
});
test('故障、已看和恢复是三件事，服务器结果优先于迟到的客户端', () => {
  const store=createDiagnostics();
  const {key}=store.record(disconnected);
  assert.equal(showAlert(store.get(key)),true);
  store.markSeen(key);
  assert.equal(showAlert(store.get(key)),false);
  assert.equal(store.get(key).status,'interrupted');
  store.record({...failure, source:'server', effect:'appointment'});
  store.record({...failure,version:98});
  store.record({...failure,source:'server',version:1});
  assert.equal(store.history().length,1);
  assert.equal(store.get(key).effect,'appointment');
  assert.equal(guidance(store.get(key)).decision,'follow_up');
  store.record({...request,source:'server',version:2,status:'completed'});
  store.record({...failure,source:'server',version:3});
  assert.equal(store.get(key).status,'recovered');
  assert.equal(store.history().length,1);
  assert.equal(showAlert(store.get(key)),false);
  store.clearHistory();
  assert.equal(store.history().length,0);
  assert.equal(store.list().length,1);
});
test('窗口、原编号和操作共同去重，分隔符不会导致跨窗合并', () => {
  const store=createDiagnostics();
  for (const id of [{windowTag:'a:b', requestId:'c'},{windowTag:'a',requestId:'b:c'}]) {
    for (const action of ['send','edit','regenerate']) {
      store.record({...failure,...id,action});
      store.record({...failure,...id,action});
    }
  }
  assert.equal(store.history().length,6);
});
test('重复点查询只读取一次，更新所有订阅者，不传正文，不丢失败步骤', async () => {
  let calls=0, events=0;
  const store=createDiagnostics({lookup: async id => {
    assert.deepEqual(id,request);
    calls++;
    return {...id,status:'completed',effect:'reminder'};
  }});
  const stop=store.subscribe(()=>events++);
  const run=store.record({...disconnected, steps:[entry('receipt','interrupted')]});
  const first=store.query(run.key);
  assert.equal(first,store.query(run.key));
  assert.equal((await first).status,'recovered');
  assert.equal(calls,1);
  assert.equal(store.get(run.key).steps.length,1);
  assert.equal(store.canQuery(run.key),false);
  assert.equal(events,2);
  stop();
  store.clear();
  assert.equal(events,2);
});
test('没有回执接口就不提供查询，错窗、错操作和未知结果不会恢复', async () => {
  const local=createDiagnostics();
  const item=local.record(disconnected);
  assert.equal(local.canQuery(item.key),false);
  assert.doesNotMatch(guidance(item).message,/点「查询/);
  for (const change of [null, {action:'edit'}, {windowTag:'second'}, {requestId:'other'}, {status:'bad'}]) {
    const store=createDiagnostics({lookup:id=>change && {...id,status:'completed',...change}});
    const row=store.record(disconnected);
    await assert.rejects(store.query(row.key),/没.*查到/);
    assert.equal(store.get(row.key),row);
  }
});
test('清除、淘汰、同号新记录和并发更新后迟到的查询不能覆盖现状', async () => {
  for (const op of ['clear','history','replace','newer','evict']) {
    const gate=deferred();
    const store=createDiagnostics({limit:1,lookup:()=>gate.promise});
    const {key}=store.record(disconnected);
    const pending=store.query(key);
    await Promise.resolve();
    if (op==='clear') store.clear();
    if (op==='history') store.clearHistory();
    if (op==='replace') { store.clear(); store.record(disconnected); }
    if (op==='newer') store.record({...failure,source:'server',version:5});
    if (op==='evict') store.record({...failure,requestId:'other',at:Date.now()+1});
    const before=store.list();
    gate.resolve({...request,status:'completed'});
    await pending;
    assert.deepEqual(store.list(),before);
  }
});
test('回执超时只停止读取，不重试、不把迟到结果写回', async () => {
  let calls=0,signal;
  const gate=deferred();
  const store=createDiagnostics({timeoutMs:10,lookup:(_id, options)=>{
    calls++; signal=options.signal; return gate.promise;
  }});
  const run=store.record(disconnected);
  await assert.rejects(store.query(run.key),/没有重发/);
  gate.resolve({...request,status:'completed'});
  await Promise.resolve();
  assert.equal(signal.aborted,true);
  assert.equal(calls,1);
  assert.equal(store.get(run.key),run);
});
test('诊断只导出白名单字段，存储不接受任意正文、供应商文字或嵌套数据', () => {
  const storage=memory();
  const store=createDiagnostics({storage, storageKey:'example'});
  const bad='private-canary';
  const record=store.record({...failure,windowTag:'window-internal',requestId:'id-internal',
    reason:bad, raw:bad, body:bad, tags:[bad], error:{message:bad}, httpStatus:bad, operation:bad,
    steps:[{name:bad,status:'failed',reason:bad,durationMs:bad,content:bad}],
    cache:[{input:bad,read:bad,write:bad,ttl:bad}]});
  assert.doesNotMatch(storage.getItem('example'),/private-canary/);
  const exported=report({...record, text:bad, reason:'__proto__'});
  assert.doesNotMatch(JSON.stringify(exported),/private-canary|window-internal|id-internal|__proto__/);
  assert.equal(exported.steps[0].name,'other');
  assert.equal(exported.cache[0].read,null);
  assert.throws(()=>{record.steps[0].name=bad;},TypeError);
});
test('可选存储按上限重载，已看和清除状态不会复活', () => {
  const storage=memory();
  const open=()=>createDiagnostics({storage,storageKey:'sample',limit:2});
  const store=open();
  for(let i=1;i<=3;i++) store.record({...failure,requestId:'id-'+i,at:i});
  assert.deepEqual(open().list().map(row=>row.at),[3,2]);
  store.markSeen(store.list()[0].key);
  assert.ok(open().history()[0].seen);
  store.clearHistory();
  assert.equal(open().history().length,0);
  store.clear();
  assert.equal(open().list().length,0);
});
test('存储读写失败保留内存副本，无效记录在入口拒绝', () => {
  const store=createDiagnostics({storage:{},storageKey:'unavailable'});
  assert.equal(store.storageState,'error');
  store.record(failure);
  assert.equal(store.history().length,1);
  for (const item of [null,{}, {...failure,at:-1},{...failure,steps:[null]},
    {...failure,requestId:'two words'}, {...failure,status:'__proto__'}, {...failure,cache:Array(65)}]) {
    assert.throws(()=>store.record(item),TypeError);
  }
});
test('缓存分用途与时长汇总，未知读取量不计为零', () => {
  const store=createDiagnostics();
  store.record({...request,status:'completed',cache:[
    {read:0,ttl:'5m'}, {read:null,ttl:'5m'}, {read:1,ttl:'5m'}, {read:24,ttl:'1h'}
  ]});
  store.record({...request,action:'summary',status:'completed',cache:[{read:10,ttl:'5m'}]});
  const totals=cacheTotals(store.list());
  assert.equal(totals.length,3);
  assert.deepEqual(totals[0],{action:'send',ttl:'5m',calls:3,hit:1,miss:1,unknown:1,read:1,write:0,writeSamples:0});
});
