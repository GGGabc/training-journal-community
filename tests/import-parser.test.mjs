import test from 'node:test';
import assert from 'node:assert/strict';
import {parseImport} from '../dist/importer.js';

const today = '2026-12-16'; // Wednesday
function parse(raw) {
  const result = parseImport(raw, today);
  assert.deepEqual(result.errors, [], raw);
  for (const entry of result.entries) assert.deepEqual(entry.errors, [], raw);
  return result;
}

test('同一训练日支持中文、数字、相对日期和跨周表达', () => {
  const dates = [
    ['2026年12月16日 周三',today], ['12/16',today], ['12.16',today], ['2026.12.16',today],
    ['昨天','2026-12-15'], ['前天','2026-12-14'], ['上周日','2026-12-13'], ['下周一','2026-12-21'],
    ['2024-02-29','2024-02-29']
  ];
  for (const [label, expected] of dates) {
    const data = parse(label+' 卧推 3×12');
    assert.deepEqual(data.dates, [expected], label);
    assert.equal(data.entries[0].name, '卧推');
  }
  const same = parse('2026年12月16日 卧推 2×8\n今日 划船 3×15\n星期三 深蹲 4×10');
  assert.deepEqual(same.dates,[today]);
  assert.equal(same.entries.length,3);
});

test('凌晨 1 点切换训练日，绝对时间可跨年，相对训练日不重复回退', () => {
  const same = parse('2025-12-31 23:59 卧推 3×8\n2026-01-01 00:59 划船 2×10');
  assert.deepEqual(same.dates, ['2025-12-31']);
  assert.deepEqual(parse('2026-01-01 01:00 卧推 3×8').dates, ['2026-01-01']);
  assert.deepEqual(parse('昨天 00:30 划船 2×10').dates, ['2026-12-15']);
});

test('跨训练日整批拦截，包括同行分隔和相邻一分钟跨界', () => {
  for (const raw of [
    '昨日 卧推 3×12；今天 硬拉 2×5',
    '2026-12-16 00:59 卧推 3×12\n2026-12-16 01:00 硬拉 2×5',
    '上周三 卧推 3×12\n本周三 硬拉 2×5'
  ]) {
    const result = parseImport(raw,today);
    assert.equal(result.dates.length,2);
    assert.match(result.errors.join(' '),/多个训练日/);
  }
});

test('日期不存在、时间越界、星期不符和空原文不能提交', () => {
  for (const label of ['2025-02-29','2026-13-01','2026-12-16 24:00','今天 19:70','2026-12-16 星期一']) {
    assert.ok(parseImport(label+' 卧推 2×12',today).errors.length,label);
  }
  for (const raw of ['', '   ', '训练日期：2026-12-16']) {
    assert.match(parseImport(raw,today).errors.join(' '),/没有找到动作/);
  }
});

test('星号清单、全角数值、康复标记与括号内的日期备注互不干扰', () => {
  const raw = '训练记录：\n* **卧推** 3\\*10 22.5kg *俯卧撑 12次\n【康复】划船 ３组，每组１０次 １７．５千克（昨天 20 次；慢放）';
  const {entries,dates} = parse(raw);
  assert.deepEqual(dates,[]);
  assert.deepEqual(entries.map(e=>[e.name,e.kind,e.sets.length,e.sets[0].kg,e.sets[0].reps]), [
    ['卧推','formal',3,22.5,10],['俯卧撑','formal',1,null,12],['划船','rehab',3,17.5,10]
  ]);
  assert.equal(entries[2].note,'（昨天 20 次；慢放）');
});

test('不同重量、次数和逐组分配均保留原顺序', () => {
  const {entries} = parse('卧推 35kg×12 37.5kg×10 40kg×8；俯卧撑 10次、8次、6次\n划船 3×10 30kg 35公斤 32.5kg');
  assert.deepEqual(entries.map(e=>e.sets.map(s=>[s.kg,s.reps])),[
    [[35,12],[37.5,10],[40,8]],[[null,10],[null,8],[null,6]],[[30,10],[35,10],[32.5,10]]
  ]);
});

test('重量分配不完整须逐组核对，完全未填重量允许直接记录', () => {
  const {entries:[partial,blank]} = parse('划船 4×15 2组40kg 1组35kg\n俯卧撑 2×12');
  assert.deepEqual(partial.sets.map(s=>[s.kg,s.needsWeight]),[[40,false],[40,false],[35,false],[null,true]]);
  assert.ok(blank.sets.every(s=>s.kg===null && !s.needsWeight));
});

test('缺动作、缺次数、零值、超限和含糊重量均标记具体错误行', () => {
  for (const raw of ['3×12 30kg','卧推 30kg','卧推 3组','卧推 3×0','卧推 0×8','卧推 501×10',
    '卧推 3×10 4组35kg','卧推 4×10 30kg 35kg','卧推 3×10 30kg 待定']) {
    const {entries} = parseImport('深蹲 3×10\n'+raw,today);
    assert.deepEqual(entries[0].errors,[]);
    assert.ok(entries[1].errors.length,raw);
  }
  assert.equal(parse('卧推 500×10').entries[0].sets.length,500);
});
