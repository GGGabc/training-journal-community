import test from 'node:test';
import assert from 'node:assert/strict';
import {forExercise, historyNames, personalBest, representative, selectComparison, trainingTotals, trendFor} from '../dist/progress.js';

const day = '2026-12-16', prior = '2026-12-02';
const record = (id, sets, changes={}) => ({profileId:'p', id, day, exercise:'卧推', kind:'formal', sets, ...changes});
const dataset = (...segments) => ({profile:{id:'p'}, exercises:[], segments, picks:{}});
const row = (kg, reps) => ({kg, reps});

test('comparison honours the selected round and ranks every eligible round, regardless of representatives', () => {
  const longer = record('a', [row(40,8), row(40,8)], {day:prior});
  const peak = record('b', [row(50,5)], {day:prior});
  const today = record('c', [row(45,10)]);
  const data = dataset(longer, peak, today, record('rehab', [row(90,2)], {kind:'rehab'}));
  assert.equal(representative(data, prior, '卧推').chosen, longer);
  const chart = selectComparison(data, day, '卧推');
  assert.equal(chart.best, peak);
  assert.equal(chart.previous, longer);
  assert.equal(chart.today, today);
  const pinned = selectComparison(data, prior, '卧推', 'b');
  assert.equal(pinned.today, peak);
  assert.equal(pinned.previous, null);
  today.sets[0].kg = 55;
  assert.equal(selectComparison(data, day, '卧推').best, today);
  assert.equal(selectComparison(data, prior, '卧推').best, peak);
  assert.equal(personalBest(data, day, '卧推').sets, today.sets);
});

test('a pinned round does not overwrite the saved tie-breaker', () => {
  const data = dataset(record('a', [row(40,6)]), record('b', [row(60,4)]));
  const pending = selectComparison(data, day, '卧推').pending;
  assert.equal(pending[0].candidates.length, 2);
  data.picks[day+'|卧推'] = 'a';
  assert.equal(selectComparison(data, day, '卧推', 'b').today.id, 'b');
  assert.equal(selectComparison(data, day, '卧推').today.id, 'a');
  assert.equal(selectComparison(data, day, '卧推').best.id, 'b');
});

test('second load is eligible for a record, while a named second movement is independently searchable', () => {
  const double = record('d', [{...row(5,10), second:row(12.5,8)}], {exercise:'飞鸟'});
  const combo = record('c', [{id:'z', ...row(11,8), second:{exercise:'弯举', ...row(18,15)}}], {exercise:'锤式＋弯举'});
  const data = dataset(double, combo);
  assert.equal(personalBest(data, day, '飞鸟').load, 12.5);
  assert.equal(personalBest(data, day, combo.exercise).load, 11);
  assert.equal(personalBest(data, day, '锤式').load, 11);
  assert.equal(personalBest(data, day, '弯举').load, 18);
  assert.equal(forExercise(combo, '弯举').sets[0].id, 'z');
  assert.equal(selectComparison(data, day, '弯举','c').today.id, 'c');
  assert.deepEqual(historyNames(data), ['飞鸟','锤式＋弯举','锤式','弯举']);
  assert.equal(trendFor(data, day, '飞鸟', 4)[0].kg, 12.5);
  assert.deepEqual(trainingTotals(data.segments), {exercises:2, sets:2, reps:41, volume:508, assisted:0, unloaded:0, rehab:0});
});

test('bodyweight and assisted sets rank by reps and never add kg to training volume', () => {
  const data = dataset(record('a',[row(50,3),row(20,8)],{exercise:'引体（辅助）'}),
    record('b',[row(0,9),row(null,12)],{exercise:'自重深蹲'}),
    record('c',[row(20,5)],{kind:'rehab'}));
  assert.equal(personalBest(data,day,'引体（辅助）').set.reps,8);
  assert.equal(personalBest(data,day,'自重深蹲').set.reps,12);
  assert.equal(trendFor(data,day,'引体（辅助）',4)[0].kg,null);
  assert.deepEqual(trainingTotals(data.segments), {exercises:2,sets:4,reps:32,volume:0,assisted:11,unloaded:21,rehab:1});
});

test('4/12 week windows include the end date, skip rest days and combine all formal rounds by date', () => {
  const days = ['2026-09-23','2026-09-24','2026-11-18','2026-11-19',day,day,'2026-12-17'];
  const data = dataset(...days.map((date,i)=>record(String(i),[row(15+i,8)],{day:date})));
  assert.deepEqual(trendFor(data,day,'卧推',12).map(s=>s.day),days.slice(1,5));
  const trend = trendFor(data,day,'卧推',4);
  assert.deepEqual(trend.map(s=>s.day),['2026-11-19',day]);
  assert.equal(trend[1].totals.sets,2);
  assert.equal(trend[1].kg,20);
});
