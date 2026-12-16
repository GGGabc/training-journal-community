import assert from 'node:assert/strict';

export async function run({page, login, check, today}) {
  const el=selector=>page.locator(selector);
  const button=name=>el(`[data-act="${name}"]`);
  const field=name=>el(`[data-field="${name}"]`);
  const source=el('#import-source'), commit=button('commit'), current=el('.tr-exercise h2');
  const rows=el('.tr-set strong'), choice=field('action');
  const firstBatch='今天 宽距下拉 3×15 1组40kg（慢放）\n卧推 2×10 25kg';
  const combo='双臂锤式＋双臂弯举';
  const yesterday=new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
  async function open() {
    await el('[data-tr=import]').click();
    assert.equal(await source.inputValue(),'');
    assert.ok(await button('parse').isDisabled());
  }
  async function parse(text) {
    await source.fill(text);
    await button('parse').click();
    await commit.waitFor();
  }
  async function save(name,count) {
    assert.ok(await commit.isEnabled());
    await commit.click();
    assert.equal(await current.textContent(),name);
    assert.equal(await rows.count(),count);
    assert.equal(await el('.tr-date-line b').textContent(),today);
  }

  await check('训练原文默认空白，手动填入示例，返回后可恢复核对草稿', async()=>{
    await login(page);
    await open();
    await button('sample').click();
    assert.match(await source.inputValue(),/高位下拉/);
    await parse(firstBatch);
    await field('kg').nth(1).fill('35');
    await button('back').click();
    await open();
    await button('restore').click();
    assert.equal(await source.inputValue(),firstBatch);
    assert.equal(await field('kg').nth(1).inputValue(),'35');
    assert.ok(await commit.isDisabled());
  });

  await check('跨日和缺次数整批拦截，手改日期不能绕过', async()=>{
    await parse('昨天 平板卧推 1×5\n今日 硬拉 2×8');
    assert.match(await el('[data-results] [role=alert]').innerText(),/多个训练日/);
    assert.ok(await commit.isDisabled());
    await field('day').fill(yesterday);
    assert.ok(await commit.isDisabled());
    await parse('今日 平板卧推 1×5\n硬拉 30kg');
    assert.ok(await commit.isDisabled());
    assert.match(await el('[data-item="1"] [role=alert]').innerText(),/次数/);
  });

  await check('补重量、确认无重量后导入，当前动作切到当天最后一项', async()=>{
    await parse(firstBatch);
    assert.equal(await field('day').inputValue(),today);
    await field('kg').nth(1).fill('35');
    assert.ok(await commit.isDisabled());
    await field('noWeight').last().click();
    await save('卧推',2);
    assert.deepEqual(await rows.allTextContents(),['25 kg × 10 次','25 kg × 10 次']);
  });

  await check('原文重复禁止提交，同内容换写法自动跳过，前缀一致只补后续组', async()=>{
    await open();
    await parse(firstBatch);
    assert.ok(await commit.isDisabled());
    assert.match(await commit.innerText(),/已经导入/);
    await parse('卧推 2组每组10次 25公斤');
    assert.equal(await choice.inputValue(),'skip');
    await save('卧推',2);
    await open();
    await parse('卧推 3×10 25kg');
    assert.ok(await commit.isDisabled());
    await choice.selectOption('append');
    await save('卧推',3);
  });

  await check('内容变化禁止追加，可修正原轮、另开新轮并选择指定轮核对', async()=>{
    await open();
    await parse('卧推 4×10 30kg');
    assert.equal(await choice.locator('[value=append]').count(),0);
    await choice.selectOption('replace');
    await save('卧推',4);
    assert.deepEqual(await rows.allTextContents(),Array(4).fill('30 kg × 10 次'));
    await open();
    await parse('卧推 1×8 35kg');
    await choice.selectOption('new');
    await save('卧推',1);
    await open();
    await parse('卧推 2×8 35kg');
    assert.equal(await field('targetId').locator('option').count(),3);
    await field('targetId').selectOption({label:'第 2 段 · 1 组'});
    await choice.selectOption('append');
    await save('卧推',2);
    assert.deepEqual(await rows.allTextContents(),Array(2).fill('35 kg × 8 次'));
  });

  await check('辅助重量、组合动作逐段纠错，新增与移除按整组处理', async()=>{
    await open();
    await parse('双杠臂屈伸（辅助） 1×12 30kg\n'+combo+' 2×(15+15) 10kg+5kg');
    assert.match(await el('[data-item="0"] [data-summary]').textContent(),/辅助 30 kg/);
    await el('[data-details="1"] summary').click();
    await field('secondKg').last().fill('7.5');
    await field('secondReps').last().fill('0');
    assert.ok(await commit.isDisabled());
    await field('secondReps').last().fill('12');
    await button('add-set').last().click();
    assert.equal(await field('secondKg').count(),3);
    assert.equal(await field('secondKg').last().inputValue(),'7.5');
    await button('remove-set').last().click();
    await save(combo,2);
    assert.equal(await rows.last().innerText(),'双臂锤式 10 kg × 15 次 ＋ 双臂弯举 7.5 kg × 12 次');
    assert.equal(await el('[data-form=record] [name=secondReps]').inputValue(),'12');
  });

  await check('补录昨日康复不切换当前动作，历史可核对日期、重量、备注与组数', async()=>{
    await open();
    await parse('昨日 【康复】肩外旋 2×12 2.5kg');
    assert.equal(await field('day').inputValue(),yesterday);
    await save(combo,2);
    await el('[data-nav=history]:visible').click();
    await el('.tr-record').first().waitFor();
    const card=name=>el('.tr-record').filter({has:page.getByRole('heading',{name,exact:true})});
    assert.equal(await el('.tr-record').count(),6);
    assert.equal(await card('卧推').count(),2);
    assert.match(await card('肩外旋').innerText(),/康复/);
    assert.ok((await card('肩外旋').innerText()).includes(yesterday));
    const pull=card('宽距下拉');
    assert.match(await pull.innerText(),/慢放/);
    await pull.locator('summary').click();
    assert.deepEqual(await pull.locator('.tr-set strong').allTextContents(),
      ['40 kg × 15 次','35 kg × 15 次','未填重量 × 15 次']);
  });

  await check('拦下负数、无效时间与超量逐组输入，纠正后可直接保存', async()=>{
    await el('[data-nav=today]:visible').click();
    await open();
    for (const raw of ['卧推 -2×10 30kg','卧推 -10kg×15','周三 25:90 划船 20次',
        '2026-12-16 23:59:99 卧推 2×10', '卧推 '+'10次 '.repeat(501)]){
      await parse(raw);
      assert.ok(await commit.isDisabled(),raw.slice(0,30));
    }
    const day='日一二三四五六'[new Date(today+'T12:00:00Z').getUTCDay()];
    await parse('周'+day+' 20:10 测试划船 ２✖️１０ ３５kgs');
    await save('测试划船',2);
    assert.equal(await rows.first().innerText(),'35 kg × 10 次');
  });
}
