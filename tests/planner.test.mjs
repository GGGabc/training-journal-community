import test from 'node:test';
import assert from 'node:assert/strict';
import {weekDates, dayTemplates, goalText} from '../dist/templates.js';
import {weeklyStats, writePlan} from '../dist/planner.js';
import {planForDate, targetsForDate} from '../dist/store.js';

const monday='2026-12-28', friday='2027-01-01';
const blank=()=>({profile:{id:'a'},plan:Array.from({length:7},()=>[]),dayPlans:{},weekTargets:{},dayTargets:{},segments:[],templates:{}});

test('local training weeks include both sides of New Year and start on Monday',()=>{
  assert.equal(weekDates(friday)[0],monday);
  assert.equal(weekDates(friday)[6],'2027-01-03');
  assert.deepEqual(weekDates('2027-01-03'),weekDates(monday));
});

test('applying and removing a single day override preserves repeating weights, notes and rest',()=>{
  const d=blank();
  const [chest,back,legs]=dayTemplates(d);
  assert.deepEqual([chest,back,legs].map(t=>t.days[0].length),[5,6,6]);
  assert.equal(back.targets[0][2].target,'4 组 × 15 次');
  const goals=legs.targets[0].map((g,i)=>i===1?{...g,kg:12.5,restSeconds:0}:g);
  writePlan(d,friday,4,true,{names:legs.days[0],targets:goals});
  assert.match(goalText(targetsForDate(d,friday)[1]),/15＋20.*12.5 kg.*不计时/);
  writePlan(d,friday,4,false,{names:chest.days[0],targets:chest.targets[0]});
  assert.deepEqual(planForDate(d,friday),chest.days[0]);
  writePlan(d,friday,4,false,{names:[]});
  assert.deepEqual(planForDate(d,friday),[]);
  assert.equal(d.dayTargets[friday],undefined);
  delete d.dayPlans[friday];
  assert.deepEqual(targetsForDate(d,friday),goals);
  assert.equal(legs.targets[0][1].kg,undefined);
});

test('weekly report separates on-plan progress from extra sets, rest-day exercise and rehab',()=>{
  const d=blank(), goal={exercise:'划船',phase:'formal',target:'2 组 × 15 次'};
  writePlan(d,monday,0,true,{names:['划船'],targets:[goal]});
  const round={exercise:'划船',profileId:'a',kind:'formal',day:monday,sets:[{}, {}, {}]};
  d.segments.push(round,{...round,day:friday},{...round,kind:'rehab'},{...round,profileId:'b'},{...round,day:'2026-12-27'});
  const week=weeklyStats(d,friday);
  assert.equal(week[0].total,2);
  assert.equal(week[0].completed,2);
  assert.equal(week[4].completed,0);
  assert.equal(week.reduce((n,r)=>n+r.logged,0),6);
});
