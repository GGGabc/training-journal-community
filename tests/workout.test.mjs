import test from 'node:test';
import assert from 'node:assert/strict';
import {
  workoutForDay, workoutSummary, removeEmptyWorkout, formatDuration, planProgress,
  nextExercise, startRest, adjustRest, cancelRest
} from '../dist/workout.js';

const day = '2026-12-07';
const first = '卧推', second = '划船', third = '引体向上';
const start = '2026-12-07T02:00:00.000Z';
const end = '2026-12-07T03:01:05.000Z';
const set = {kg:22.5, reps:10};
const segment = (exercise, sets, extra={}) => ({
  exercise, day, profileId:'me', kind:'formal', workoutId:'current', sets, ...extra
});
const dataFor = segments => ({
  profile:{id:'me'}, segments,
  workouts:{current:{day,startedAt:start,endedAt:null}}
});

test('one training session includes multiple rounds and counts both parts of a set once', () => {
  const data=dataFor([
    segment(first,[set,set]),
    segment(second,[{...set,second:{kg:12.5,reps:15}}]),
    segment(first,[set],{kind:'rehab'}),
    segment(first,[set],{workoutId:'other'}),
    segment(first,[set],{profileId:'other'}),
    segment(first,[set],{day:'2026-12-06'})
  ]);
  assert.equal(workoutForDay(data,day),'current');
  assert.equal(workoutForDay(data,'2026-12-06'),'');
  const {segments,exercises,sets,reps,seconds}=workoutSummary(data,'current',Date.parse(end));
  assert.deepEqual([segments.length,exercises,sets,reps,seconds],[3,2,4,55,3665]);
  assert.equal(formatDuration(seconds),'01:01:05');
  assert.equal(formatDuration(-1),'00:00');
  assert.equal(formatDuration(91),'01:31');
  data.workouts.current.endedAt=end;
  assert.equal(workoutForDay(data,day),'');
  assert.equal(workoutSummary(data,'current',Date.parse(end)+60000).seconds,seconds);
});

test('removing the last set removes the workout without touching other sessions', () => {
  const data=dataFor([segment(first,[set])]);
  data.workouts.other={day,startedAt:start,endedAt:end};
  removeEmptyWorkout(data,'current');
  assert.ok(data.workouts.current);
  data.segments[0].sets=[];
  removeEmptyWorkout(data,'current');
  assert.deepEqual(Object.keys(data.workouts),['other']);
});

test('plan progress caps extra sets and offers the next unfinished exercise, wrapping around', () => {
  const data=dataFor([
    segment(first,[set,set,set]),segment(first,[set]),segment(second,[set]),
    segment(second,[set],{kind:'rehab'}),segment(second,[set],{profileId:'other'}),
    segment(third,[set],{day:'2026-12-06'})
  ]);
  const goals=[
    {exercise:first,phase:'warmup',target:'1 组 × 10 次'},
    {exercise:first,phase:'formal',target:'3 组 × 15 次'},
    {exercise:second,phase:'formal',target:'2 组 ×（15＋20）次'},
    null
  ];
  const progress=planProgress(data,day,[first,second,third],goals);
  assert.equal(progress.total,5);
  assert.equal(progress.completed,4);
  assert.deepEqual(progress.items.get(first),{count:4,target:3});
  assert.equal(nextExercise(progress,first),second);
  assert.equal(nextExercise(progress,second),third);
  assert.equal(nextExercise(progress,third),second);
});

test('rest deadlines belong to the account and last saved set, with offset, skip and opt-out', t => {
  const saved=new Map();
  const old=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    setItem:(key,value)=>saved.set(key,value),getItem:key=>saved.get(key)??null,removeItem:key=>saved.delete(key)
  }});
  t.after(()=>{if(old)Object.defineProperty(globalThis,'localStorage',old);else delete globalThis.localStorage});
  t.mock.method(Date,'now',()=>1000);
  startRest('one',90,'session','a');
  startRest('two',45,'session','b');
  const deadlines=()=>Array.from(saved.values(),value=>JSON.parse(value).until);
  assert.deepEqual(deadlines(),[91000,46000]);
  adjustRest('one',15);adjustRest('two',-15);
  assert.deepEqual(deadlines(),[106000,31000]);
  cancelRest('one','b');
  assert.equal(saved.size,2);
  cancelRest('two','b');
  adjustRest('one',0);
  assert.equal(saved.size,0);
  startRest('one',0,'session','c');
  assert.equal(saved.size,0);
});
