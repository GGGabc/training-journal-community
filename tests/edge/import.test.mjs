import test from 'node:test';
import assert from 'node:assert/strict';
import {parseImport} from '../../dist/importer.js';

const today = '2026-12-16';
const parse = raw => parseImport(raw,today);

test('错记或校验 · 星期后的时间应从动作名移除', () => {
  const data = parse('周三 20:10 划船 20次');
  assert.deepEqual(data.errors,[]);
  assert.deepEqual(data.dates,[today]);
  assert.equal(data.entries[0].name,'划船');
});

for (const [title,raw] of [
  ['星期后的非法时间','周三 25:90 划船 20次'],
  ['越界的秒数','2026-12-16 23:59:99 卧推 2×10'],
  ['负组数','卧推 -2×10 30kg'],
  ['负重量','卧推 -10kg×15'],
  ['逐组列出超过 500 组','卧推 '+'10次 '.repeat(501)]
]) {
  test('错记或校验 · 应拒绝'+title, () => {
    const result = parse(raw);
    assert.ok(result.errors.length || result.entries.some(e=>e.errors.length),
      '未提示错误，可能按错误的动作或数值保存');
  });
}

for (const [title,raw] of [
  ['手机乘号带变体选择符','卧推 ２✖\uFE0F１０ ３５kg'],
  ['英文复数重量单位','卧推 2×10 35kgs']
]) {
  test('可选容错 · 应识别'+title, () => {
    const {errors,entries:[item]} = parse(raw);
    assert.deepEqual(errors,[]);
    assert.deepEqual(item.errors,[]);
    assert.equal(item.name,'卧推');
    assert.deepEqual(item.sets.map(s=>[s.kg,s.reps]),[[35,10],[35,10]]);
  });
}
