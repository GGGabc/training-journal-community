import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, goalsForExercise, isWarmupOnly, planForDate, reorderTargets, targetsForDate } from '../dist/store.js';

const warmup = {exercise:'哑铃飞鸟',phase:'warmup',target:'2 组 × 15 次',note:'顶峰停 1 秒'};
const formal = {exercise:'哑铃飞鸟',phase:'formal',target:'4 组 ×（15＋20）次',note:'两个重量'};
const monday = '2026-12-07';

test('skip only tagged warmups while keeping the matching working target and the unedited source', () => {
  const plan = [[warmup.exercise,'推肩',formal.exercise],[],[],[],[],[],[]];
  const data = {plan,weekTargets:{0:[warmup,null,formal]},dayPlans:{},dayTargets:{}};
  assert.deepEqual(planForDate(data,monday),['推肩',formal.exercise]);
  assert.deepEqual(targetsForDate(data,monday),[null,formal]);
  assert.deepEqual(goalsForExercise(data,monday,formal.exercise),[formal]);
  assert.equal(isWarmupOnly(data,monday,formal.exercise),false);
  assert.equal(isWarmupOnly(data,monday,'自选动作'),false);
  assert.deepEqual(data.weekTargets[0],[warmup,null,formal]);
  assert.deepEqual(reorderTargets([null,formal],[formal.exercise,formal.exercise,'热身'],[formal.exercise,formal.exercise]),[null,formal,null]);
  data.dayPlans[monday] = [formal.exercise];
  assert.deepEqual(targetsForDate(data,monday),[null]);
  data.dayTargets[monday] = [warmup];
  assert.deepEqual(planForDate(data,monday),[]);
  assert.equal(isWarmupOnly(data,monday,formal.exercise),true);
  data.dayPlans[monday].push(formal.exercise);
  assert.deepEqual(planForDate(data,monday),[formal.exercise]);
  assert.equal(isWarmupOnly(data,monday,formal.exercise),false);
  data.dayPlans[monday].pop();
  data.dayTargets[monday] = [formal];
  assert.deepEqual(goalsForExercise(data,monday,formal.exercise),[formal]);
  delete data.dayPlans[monday];
  assert.deepEqual(goalsForExercise(data,monday,formal.exercise),[formal]);
});

test('account caches, drafts of edits, and manual backup ownership remain isolated', () => {
  const memory=new Map();
  Object.defineProperties(globalThis,{
    localStorage:{configurable:true,value:{getItem:k=>memory.get(k)||null,setItem:(k,v)=>memory.set(k,v)}},
    location:{configurable:true,value:new URL('https://fixture.invalid/fitness/')},
    window:{configurable:true,value:new EventTarget()},
    document:{configurable:true,value:new EventTarget()},
    navigator:{configurable:true,value:{onLine:false}},
  });
  let selected='sample01';
  const opened=[];
  const open=username=>{
    const store=createStore({username,onUpdate(){},onUnauthorized(){},isCurrent:()=>selected===username});
    opened.push(store);return store;
  };
  try {
    memory.set('fitness-journal-v1',JSON.stringify({format:1,data:{profile:{name:'Unassigned cached data'}}}));
    const one=open('sample01');
    assert.equal(one.data.profile.name,'我');
    const old={format:'fitness-journal',version:1,data:structuredClone(one.data)};
    delete old.data.dayTargets;
    delete old.data.weekTargets;
    old.data.profile={id:'original-private-id',name:'原个人资料'};
    old.data.plan[0]=['旧版动作'];
    assert(one.restoreBackup(old));
    assert.equal(one.data.profile.id,'fitness-sample01');
    assert.equal(one.data.profile.name,'原个人资料');
    assert(one.change(d=>{
      d.dayPlans[monday]=[warmup.exercise,formal.exercise];
      d.dayTargets[monday]=[warmup,formal];
      d.weekTargets[0]=[{exercise:'旧版动作',phase:'formal',target:'4组'}];
    }));
    const withGoals=one.exportBackup();
    assert(one.change(d=>{d.dayPlans[monday]=['新动作']; d.plan[0]=[]}));
    assert.deepEqual(one.data.dayTargets,{});
    assert.deepEqual(one.data.weekTargets,{});
    assert(one.restoreBackup(withGoals));
    assert.deepEqual(goalsForExercise(one.data,monday,formal.exercise),[formal]);
    assert.deepEqual(one.exportBackup().data.dayTargets[monday],[warmup,formal]);
    assert.throws(()=>one.restoreBackup({...withGoals,data:{...withGoals.data,dayTargets:{[monday]:[{...formal,phase:'其他'}]}}}));
    const backup=one.exportBackup();
    assert.equal(backup.username,'sample01');
    assert.equal(backup.server,'https://fixture.invalid');
    selected='sample02';
    const two=open('sample02');
    assert.equal(two.data.profile.name,'我');
    assert.deepEqual(two.data.plan[0],[]);
    assert.throws(()=>two.restoreBackup(old));
    assert.throws(()=>two.restoreBackup(backup));
    assert.throws(()=>two.restoreBackup({...two.exportBackup(),server:'https://other.invalid'}));
    assert.equal(one.change(d=>{d.profile.name='wrong'}),false);
    assert(two.change(d=>{d.profile.name='二号'}));
    selected='sample01';
    assert.equal(open(selected).data.profile.name,'原个人资料');
    assert.equal(JSON.parse(memory.get('fitness-journal-v1')).data.profile.name,'Unassigned cached data');
  } finally {
    opened.forEach(s=>s.dispose());
  }
});
