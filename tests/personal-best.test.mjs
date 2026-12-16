import test from 'node:test';
import assert from 'node:assert/strict';
import { personalBest } from '../dist/training.js';

const day = '2026-12-07';
const exercise = '杠铃平板卧推';
const set = (kg, reps) => ({ kg, reps });
const segment = (sets, changes = {}) => ({
  profileId: 'me', exercise, day, kind: 'formal', sets, ...changes
});
const data = segments => ({ profile: { id: 'me' }, segments });

test('the heaviest actual set across all formal segments wins, including the selected date', () => {
  const peak = set(62.5, 5);
  const history = data([
    segment([set(50, 10), set(50, 12), set(50, 10)]),
    segment([peak]),
    segment([set(62.5, 5)], { day: '2026-12-06' }),
    segment([set(62.5, 3), set(0, 90), set(null, 100)]),
    segment([set(70, 5)], { profileId: 'someone-else' }),
    segment([set(70, 5)], { kind: 'rehab' }),
    segment([set(70, 5)], { exercise: '哑铃卧推' }),
    segment([set(70, 5)], { day: '2026-12-08' })
  ]);
  assert.deepEqual(personalBest(history, day, exercise), { day, sets: [peak], set: peak, load: 62.5, assisted: false });
  assert.equal(personalBest(history, '2026-12-06', exercise).day, '2026-12-06');
  assert.equal(personalBest(history, '2026-12-05', exercise), null);
});

test('the full round containing the peak retains its own set order and never combines same-day rounds', () => {
  const first = segment([set(35, 12), set(50, 10), set(45, 8)]);
  const second = segment([set(40, 10), set(52.5, 6), set(42.5, 9), set(null, 12)]);
  const history = data([first, second]);
  const best = personalBest(history, day, exercise);
  assert.equal(best.sets, second.sets);
  assert.equal(best.set, second.sets[1]);
  assert.deepEqual(best.sets.map(row => row.kg), [40, 52.5, 42.5, null]);
  second.sets[1].kg = 47.5;
  assert.equal(personalBest(history, day, exercise).sets, first.sets);
  history.segments.shift();
  assert.equal(personalBest(history, day, exercise).sets, second.sets);
});

test('zero and unentered loads use actual repetitions, with live fallback after removal', () => {
  const record = segment([set(0, 10), set(null, 15)]);
  const history = data([record]);
  assert.equal(personalBest(history, day, exercise).set.reps, 15);
  record.sets.push(set(10, 3));
  assert.equal(personalBest(history, day, exercise).load, 10);
  record.sets.at(-1).kg = 0;
  assert.equal(personalBest(history, day, exercise).set.reps, 15);
  record.sets.splice(1, 1);
  assert.equal(personalBest(history, day, exercise).set.reps, 10);
});

test('explicitly assisted movements rank repetitions independently of reported weight', () => {
  const name = '双杠臂屈伸（辅助）';
  const rows = [set(50, 8), set(20, 12)];
  const history = data([segment(rows, { exercise: name }), segment(rows, { exercise: '无辅助引体向上' })]);
  const best = personalBest(history, day, name);
  assert.equal(best.assisted, true);
  assert.equal(best.sets, rows);
  assert.equal(best.set.reps, 12);
  assert.equal(best.load, 0);
  assert.equal(personalBest(history, day, '无辅助引体向上').load, 50);
  assert.equal(personalBest(history, day, '其他动作'), null);
});
