import test from 'node:test';
import assert from 'node:assert/strict';
import {createStore, preferredServer, saveServer, serverHome} from '../dist/store.js';

function open(t, initial=[]) {
  const memory=new Map(initial);
  const env={
    localStorage:{getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)},
    location:new URL('https://mobile.example.test/fitness/'),navigator:{onLine:false},
    window:new EventTarget(),document:new EventTarget()
  };
  for(const [name,value] of Object.entries(env)){
    const previous=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true});
    t.after(()=>previous?Object.defineProperty(globalThis,name,previous):delete globalThis[name]);
  }
  const store=createStore({username:'sample01',onUpdate(){},isCurrent:()=>true,onUnauthorized(){}});
  t.after(()=>store.dispose());
  return {store,memory};
}

test('服务器 · 默认地址、迁移、最近一次选择和本机回环',t=>{
  const {memory}=open(t);
  assert.equal(preferredServer(),'https://fitness.example.org/fitness/');
  memory.set('fitness-journal-v1',JSON.stringify({config:{url:'https://first.example.test'}}));
  assert.equal(preferredServer(),'https://first.example.test/fitness/');
  assert.equal(saveServer('  https://next.example.test:9999/fitness  '),'https://next.example.test:9999/fitness/');
  assert.equal(preferredServer(),'https://next.example.test:9999/fitness/');
  assert.equal(serverHome('http://127.0.0.1:8765'),'http://127.0.0.1:8765/fitness/');
});

test('服务器 · 无效地址和带凭据地址不能覆盖上一次选择',t=>{
  open(t);
  const saved=saveServer('https://ok.example.test');
  for(const invalid of ['','http://example.test','https://example.test/?a=1','https://example.test/#test',
    'https://user:example@host.test','https://example.test/not-fitness/']){
    assert.throws(()=>saveServer(invalid));
    assert.equal(preferredServer(),saved);
  }
});

test('设备 · 无法解析的账号缓存不被空记录覆盖',t=>{
  const key='fitness-journal.account.v2.sample01', {store,memory}=open(t,[[key,'{"bad":']]);
  assert.equal(store.getSyncInfo().status,'error');
  assert.equal(store.change(d=>{d.profile.name='覆盖'}),false);
  assert.equal(memory.get(key),'{"bad":');
});

test('数据 · 组标识、重量、次数和训练日期错误时整次写入被拒绝',t=>{
  const {store}=open(t);
  const entry={id:'s1',kg:null,reps:8,second:{kg:12.5,reps:13}};
  const segment={id:'r1',profileId:store.data.profile.id,day:'2024-02-29',kind:'formal',exercise:'推举',sets:[entry]};
  assert.ok(store.change(d=>d.segments.push(segment)));
  const original=structuredClone(store.data);
  for(const invalid of [{day:'2026-02-29'},{day:'2026-02-30'},{exercise:' '},{sets:[{id:'g',reps:15}]},
    {profileId:'different'},{sets:[entry,entry]},
    ...[{kg:-0.5},{reps:0},{reps:1.5},{kg:Infinity},{second:{kg:2,reps:-1}}].map(fields=>({sets:[{...entry,...fields}]}))]){
    assert.equal(store.change(d=>{d.segments[0]={...segment,...invalid}}),false);
    assert.deepEqual(store.data,original);
  }
});

test('数据 · 限制训练时长顺序、休息范围和身体指标取值',t=>{
  const {store}=open(t);
  const day='2026-12-16';
  assert.ok(store.change(d=>{
    d.preferences.restSeconds=3600;
    d.measurements[day]={weight:70.1,fat:16.2,arm:32,chest:89,waist:75};
    d.workouts.example={day,startedAt:day+'T09:01:00Z',endedAt:null};
  }));
  const original=structuredClone(store.data);
  for(const invalid of [d=>d.workouts.example.endedAt=day+'T09:00:00Z',
    ...[-1,1.5,3601].map(value=>d=>d.preferences.restSeconds=value),
    ...[{fat:101},{weight:0},{arm:-2},{waist:'70'},{unknown:10}].map(m=>d=>d.measurements[day]=m)]){
    assert.equal(store.change(invalid),false);
    assert.deepEqual(store.data,original);
  }
});

test('备份 · 旧数据补齐可选项，新格式跨训练日和双段记录完整还原',t=>{
  const {store}=open(t);
  const legacy=store.exportBackup();
  for(const key of ['workouts','preferences','measurements'])delete legacy.data[key];
  assert.ok(store.restoreBackup(legacy));
  assert.deepEqual(store.data.workouts,{});
  assert.deepEqual(store.data.measurements,{});
  const day='2026-12-16';
  assert.ok(store.change(d=>{
    d.preferences.restSeconds=0;
    d.measurements[day]={weight:65.5};
    d.workouts.w={day,startedAt:day+'T07:00:00Z',endedAt:day+'T07:43:00Z'};
    d.segments=[{id:'r1',exercise:'飞鸟',workoutId:'w',profileId:d.profile.id,kind:'formal',day,sets:[
      {id:'s1',kg:10,reps:12,second:{kg:5,reps:20}}]}];
    d.dayPlans['2026-12-17']=['卧推'];
  }));
  const exported=store.exportBackup();
  assert.ok(store.restoreBackup(legacy));
  assert.equal(store.data.segments.length,0);
  assert.ok(store.restoreBackup(JSON.parse(JSON.stringify(exported))));
  assert.deepEqual(store.data,exported.data);
});
