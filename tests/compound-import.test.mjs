import test from 'node:test';
import assert from 'node:assert/strict';
import { parseImport } from '../dist/importer.js';
import { formatSet, isAssisted, setFields, setValues } from '../dist/sets.js';

const day = '2026-12-16';
function entry(line) {
  const result = parseImport(line, day);
  assert.deepEqual(result.errors, []);
  assert.equal(result.entries.length, 1);
  assert.deepEqual(result.entries[0].errors, []);
  return result.entries[0];
}

test('a paired target represents four sets, each with two independent counts', () => {
  const {sets} = entry('哑铃飞鸟 4 组 ×（15＋20）次');
  assert.equal(sets.length, 4);
  for (const set of sets) {
    assert.equal(set.kg, null);
    assert.equal(set.reps, 15);
    assert.deepEqual(set.second, {kg:null, reps:20});
  }
  sets[0].second.kg = 5;
  assert.equal(sets[1].second.kg, null);
});

test('both explicit weights survive import and display in order', () => {
  const lines = [
    '哑铃飞鸟 4×(15+20) 10kg＋7.5kg',
    '哑铃飞鸟 4×(10kg×15 + 7.5kg×20)',
    '哑铃飞鸟 4组每组15+20次 10公斤、7.5公斤'
  ];
  for (const line of lines) {
    const {sets} = entry(line);
    assert.equal(sets.length, 4);
    assert.equal(formatSet(sets[0]), '10 kg × 15 次 ＋ 7.5 kg × 20 次');
    assert.deepEqual(sets[0].second, {kg:7.5, reps:20});
  }
  assert.equal(entry('哑铃飞鸟 10kg×15 + 7.5kg×20').sets.length, 1);
});

test('paired exercises keep the full name and the second exercise', () => {
  const {name, sets} = entry('双臂锤式 + 双臂弯举 4 组 ×（15＋15）次');
  assert.equal(name, '双臂锤式＋双臂弯举');
  assert.equal(sets.length, 4);
  assert.deepEqual(sets[0].second, {exercise:'双臂弯举', kg:null, reps:15});
  assert.equal(formatSet(sets[0], name), '双臂锤式 未填重量 × 15 次 ＋ 双臂弯举 未填重量 × 15 次');
});

test('assistance and bodyweight qualifiers are part of the exercise, ordinary notes are kept', () => {
  for (const raw of ['双杠臂屈伸（辅助）4×12 30kg','双杠臂屈伸 4×12 辅助30kg']) {
    const item = entry(raw + '（慢下放）');
    assert.equal(item.name, '双杠臂屈伸（辅助）');
    assert.equal(item.note, '（慢下放）');
    assert.equal(formatSet(item.sets[0], item.name), '辅助 30 kg × 12 次');
  }
  const self = entry('俯卧撑 3×12 自重');
  assert.equal(formatSet(self.sets[0], self.name), '自重 × 12 次');
  assert.equal(isAssisted('双杠臂屈伸（无辅助）'), false);
  assert.equal(isAssisted('引体向上（助力）'), true);
});

test('ordinary allocations remain distinct from two-part sets', () => {
  const item = entry('宽距高位下拉 4×15 2组40kg 2组35kg（保持行程）');
  assert.deepEqual(item.sets.map(s=>s.kg), [40,40,35,35]);
  assert.ok(item.sets.every(s=>!s.second));
  assert.equal(entry('卧推 4×12 + 25kg').sets[0].kg, 25);
  assert.ok(entry('划船 4×12 3组40kg').sets[3].needsWeight);
});

test('ambiguous or invalid pair prescriptions and multiple days are blocked', () => {
  for (const line of ['4×15+0','501×15+20','4×15+20 10kg','4×15+20+10']) {
    assert.ok(parseImport('哑铃飞鸟 '+line, day).entries[0].errors.length);
  }
  const multiple = parseImport('昨天 哑铃飞鸟 4×(15+20)\n今天 卧推 3×10', day);
  assert.match(multiple.errors[0], /多个训练日/);
});

test('new entries infer the plan, edited and drafted sets keep their actual mode', () => {
  const target = {target:'4 组 ×（15＋20）次'};
  assert.match(setFields(setValues(), '哑铃飞鸟', target), /value="double" selected/);
  assert.match(setFields(setValues(), '双臂锤式＋双臂弯举'), /value="combo" selected/);
  assert.match(setFields({id:'old',kg:10,reps:15}, '哑铃飞鸟', target), /value="single" selected/);
  assert.match(setFields({setMode:'single'}, '哑铃飞鸟', target), /value="single" selected/);
  assert.match(setFields({}, '双杠臂屈伸（辅助）'), /辅助重量/);
  const previous = {kg:10,reps:15,note:'仅上一组',second:{kg:7.5,reps:20}};
  const values = setValues(previous);
  assert.equal(values.note, '');
  assert.deepEqual(values.second, previous.second);
  assert.notEqual(values.second, previous.second);
});
