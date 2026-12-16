import test from 'node:test';
import assert from 'node:assert/strict';
import {parseImport} from '../dist/importer.js';

const parse = raw=>parseImport(raw,'2026-12-16');
function accepted(raw) {
  const result=parse(raw);
  assert.deepEqual(result.errors,[]);
  for(const item of result.entries) assert.deepEqual(item.errors,[]);
  return result;
}

test('星期和时间可交换顺序，按凌晨 1 点边界分日，周次不丢失',()=>{
  for(const [stamp,date] of [
    ['周三 ００：５９：５９','2026-12-15'],
    ['2026-12-16 星期三 0:30:12','2026-12-15'],
    ['2026-12-16T01:00:00 周三','2026-12-16'],
    ['上礼拜天 23:59:59','2026-12-13'],
    ['昨日 00:01:02','2026-12-15']
  ]){
    const result=accepted(stamp+' 卧推 2×10');
    assert.deepEqual(result.dates,[date],stamp);
    assert.equal(result.entries[0].name,'卧推');
  }
  assert.match(parse('周三 00:59 卧推 2×10\n周三 01:00 划船 3×12').errors.join(),/多个训练日/);
});

test('完整日期、相对日期和星期都校验时分秒',()=>{
  for(const stamp of ['下周一 24:00','昨日 20:60:00','2026-12-16 周三 23:59:60','周三 009:45']){
    assert.match(parse(stamp+' 卧推 2×10').errors.join(),/日期或时间无效/,stamp);
  }
});

test('列表短横线、独立分隔符及动作名中的连字符保留含义，负数不能转为正数',()=>{
  const valid=accepted('- 卧推 - 2×10 30kg\n- T-杠划船 2×8 40kg');
  assert.deepEqual(valid.entries.map(e=>e.name),['卧推','T-杠划船']);
  for(const raw of ['卧推 －2×10 30kg','卧推 − 10kg×15','卧推 -8次','卧推 2×8 -5kg','卧推 10kg×12 + -5kg×15']){
    const result=parse(raw);
    assert.deepEqual(result.dates,[]);
    assert.match(result.entries[0].errors.join(),/负数/,raw);
    assert.equal(result.entries[0].sets.length,0);
  }
});

test('英文复数单位兼容逐组、组合动作和多档重量',()=>{
  const {entries:[single,pair,allocated]}=accepted(
    '卧推 10KGS×15 12.5kgs×12\n弯举＋推肩 2✖\uFE0F(10+8) 7.5kgs+5KGS\n划船 3×12 2组30kgs 1组25kg');
  assert.deepEqual(single.sets.map(s=>s.kg),[10,12.5]);
  assert.equal(pair.sets.length,2);
  assert.deepEqual(pair.sets[0].second,{kg:5,reps:8,exercise:'推肩'});
  assert.deepEqual(allocated.sets.map(s=>s.kg),[30,30,25]);
});

test('逐组填写次数或逐组填写重量均可记录 500 组，超限不能截断保存',()=>{
  for(const part of ['10次 ','20kg×10 ']){
    assert.equal(accepted('卧推 '+part.repeat(500)).entries[0].sets.length,500);
    const item=parse('卧推 '+part.repeat(501)).entries[0];
    assert.match(item.errors.join(),/500/);
    assert.equal(item.sets.length,0);
  }
});
