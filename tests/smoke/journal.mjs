import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';

export async function run({page, login, check, today}) {
  const press='杠铃卧推', pair='双臂锤式＋双臂弯举';
  const ago=n=>new Date(Date.parse(today)-n*86400000).toISOString().slice(0,10);
  const el=selector=>page.locator(selector);
  const tr=name=>el(`[data-tr="${name}"]`);
  const go=name=>el(`[data-nav="${name}"]:visible`).click();
  const synced=()=>el('#sync-label[data-state=synced]').waitFor();
  const field=name=>el(`[data-form=record] [name="${name}"]`);
  const choose=name=>el(`[data-tr=pick-action][data-name="${name}"]`).click();
  const submit=form=>el(`[data-form="${form}"] [type=submit]`).click();
  const fill=async values=>{
    for(const [name,value] of Object.entries(values)) await field(name).fill(String(value));
  };
  async function changeDate(day) {
    await tr('choose-date').filter({visible:true}).first().click();
    await el('[data-form=date] input').fill(day);
    await submit('date');
    assert.equal(await el('.tr-date-line b').textContent(),day);
  }
  async function more(action) {
    await synced();
    const menu=el('.tr-more');
    if(await menu.getAttribute('open')===null) await menu.locator('summary').click();
    await tr(action).click();
  }
  let lastSave=0;
  async function record(values={}) {
    await fill(values);
    const rows=el('.tr-set'), before=await rows.count();
    // Respect the app's 450 ms guard against duplicate taps.
    const wait=lastSave+500-Date.now();
    if(wait>0) await delay(wait);
    await submit('record');
    lastSave=Date.now();
    assert.equal(await rows.count(),before+1,'每次保存只追加一组');
  }
  const filter=day=>el('[name=filter-day]').fill(day);
  const exercise=name=>el('select[name=exercise]').selectOption(name);

  await check('空计划不预置动作，补录两天训练不启动计时',async()=>{
    await login(page);
    await tr('switch').click();
    assert.equal(await tr('choose').count(),0);
    await tr('close').click();
    for(const [day,kg] of [[ago(42),15],[ago(1),20]]) {
      await changeDate(day);
      await tr('switch').click();
      await el('[name=new-name]').fill(press);
      await submit('new-exercise');
      await record({kg,reps:10});
      assert.equal(await tr('finish').count(),0);
      assert.equal(await el('[data-rest-bar]').count(),0);
    }
    await changeDate(today);
  });

  await check('今日计划、上次同组带入、次数校验与快捷加减',async()=>{
    await go('me');
    await el('.settings-link[data-go=plan]').click();
    for(const name of [press,pair]) {
      await el('#add-action input').fill(name);
      await el('#add-action button').click();
    }
    await el('[data-plan-goal="0"]').click();
    await el('.goal-dialog [name=sets]').fill('2');
    await el('.goal-dialog [name=reps]').fill('12');
    await el('.goal-dialog [type=submit]').click();
    await go('today');
    await tr('use-prior').click();
    assert.equal(await field('kg').inputValue(),'20');
    assert.equal(await field('reps').inputValue(),'10');
    await fill({reps:0});
    await submit('record');
    assert.equal(await el('.tr-set').count(),0);
    await fill({reps:11});
    await el('[data-step-field=reps][data-delta="1"]').click();
    await record();
    assert.equal(await el('.tr-set strong').innerText(),'20 kg × 12 次');
    await el('[data-rest-offset="15"]').click();
    await el('[data-rest-offset="-15"]').click();
    assert.ok(await el('[data-rest-bar]').isVisible());
  });

  await check('双重量草稿切换和刷新后保留，撤销和修改同步更新本轮',async()=>{
    await field('setMode').selectOption('double');
    await fill({kg:15,reps:10,secondKg:10,secondReps:7});
    await el('[data-form=record] summary').click();
    await fill({note:'双段测试'});
    await choose(pair);
    await synced();
    await page.reload();
    await tr('restore-input').click();
    assert.equal(await field('setMode').inputValue(),'double');
    assert.equal(await field('secondKg').inputValue(),'10');
    await record();
    await tr('undo').click();
    assert.equal(await el('.tr-set').count(),1);
    assert.equal(await field('secondReps').inputValue(),'7');
    assert.equal(await field('note').inputValue(),'双段测试');
    await record();
    await tr('edit-set').last().click();
    await el('[data-form=edit] [name=secondReps]').fill('8');
    await submit('edit');
    assert.equal(await el('.tr-set strong').last().innerText(),'15 kg × 10 次 ＋ 10 kg × 8 次');
    assert.match(await el('.tr-plan-strip').innerText(),/2 \/ 2 组/);
  });

  await check('达标切到组合动作，回原轮续记，另开正式轮和康复轮',async()=>{
    await tr('next-exercise').click();
    assert.equal(await field('setMode').inputValue(),'combo');
    await record({kg:8,reps:8,secondKg:6,secondReps:12});
    await choose(press);
    await tr('resume').click();
    assert.equal(await el('.tr-set').count(),2);
    await more('restart');await tr('fresh').click();
    // Both formal rounds total 470 kg. A tie must prompt for a representative.
    await record({kg:30,reps:9});
    await record({kg:20,reps:10});
    await more('restart');await tr('rehab').click();
    await record({kg:99,reps:1});
    assert.match(await el('.tr-segment').innerText(),/康复.*第 3 轮/);
    assert.deepEqual(await el('.tr-best-sets li > :last-child').allTextContents(),['30 kg × 9 次','20 kg × 10 次']);
    await tr('finish').click();
    assert.match(await el('.tr-session-stats').innerText(),/2 个动作 · 4 轮 · 6 组/);
    await tr('close').click();
  });

  await check('按日期汇总，按组合中的单个动作查找并编辑整组',async()=>{
    await synced();
    await go('history');
    await filter(today);
    assert.equal(await el('.tr-record').count(),4);
    assert.match(await el('.tr-day-totals').innerText(),/5 正式组/);
    assert.match(await el('.tr-day-totals').innerText(),/康复另计 1 组/);
    await tr('by-exercise').click();await exercise('双臂弯举');
    await el('.tr-record summary').click();
    assert.equal(await el('.tr-record .tr-set strong').innerText(),'6 kg × 12 次');
    await tr('edit-set').click();
    assert.equal(await el('[data-form=edit] [name=kg]').inputValue(),'8');
    await el('[data-form=edit] [name=secondReps]').fill('13');
    await submit('edit');
    await exercise(pair);
    assert.match(await el('.tr-record').textContent(),/8 kg × 8 次.*6 kg × 13 次/);
  });

  await check('并列轮手选代表、三图同组对比及 4/12 周趋势',async()=>{
    await exercise(press);await tr('history-compare').click();
    assert.equal(await tr('manual-pick').count(),2);
    await tr('manual-pick').first().click();
    assert.deepEqual(await el('.tr-chart h3').allTextContents(),['历史最高','上一次','选中日 · 第 1 轮']);
    assert.deepEqual(await el('.tr-chart time').allTextContents(),[today,ago(1),today]);
    assert.equal(await el('.tr-chart svg').count(),3);
    assert.match(await el('.tr-record').innerText(),/同重量多做 2 次/);
    await tr('history-trend').click();
    const dates=el('.tr-trend-list time');
    assert.deepEqual(await dates.allTextContents(),[today,ago(1)]);
    assert.match(await el('.tr-trend-list li').first().innerText(),/30 kg × 9 次[\s\S]*4 组/);
    await el('[data-weeks="12"]').click();
    assert.deepEqual(await dates.allTextContents(),[today,ago(1),ago(42)]);
    await el('[name=chart-day]').fill(ago(1));
    assert.deepEqual(await dates.allTextContents(),[ago(1),ago(42)]);
  });

  await check('删除范围限定本轮、当日计划或动作全天，其他动作及历史保留',async()=>{
    async function remove(scope) {
      await more('remove-action');
      await el(`[name=scope][value="${scope}"]`).check();
      await submit('remove');
    }
    await go('today');
    await remove('round');
    await choose(press);await tr('resume').click();
    assert.match(await el('.tr-segment').innerText(),/正式.*第 2 轮/);
    await remove('plan');
    assert.deepEqual(await tr('pick-action').allTextContents(),[pair]);
    await tr('switch').click();
    await el(`[data-tr=choose][data-name="${press}"]`).click();
    assert.equal(await el('.tr-set').count(),2);
    await remove('day');
    await go('history');await tr('by-date').click();await filter(today);
    assert.deepEqual(await el('.tr-record h2').allTextContents(),[pair]);
    await tr('all-dates').click();
    assert.deepEqual(await el('.tr-record h2').allTextContents(),[pair,press,press]);
  });

  await check('修改整轮的日期、类型和备注，刷新后原日期清空且康复轮不计对比',async()=>{
    await synced();await filter(ago(42));
    await el('.tr-record summary').click();
    await tr('edit-segment').click();
    const form=el('[data-form=segment]');
    await form.locator('[name=date]').fill(ago(41));
    await form.locator('[name=kind]').selectOption('rehab');
    await form.locator('[name=note]').fill('整轮改为康复');
    await submit('segment');
    await synced();await page.reload();
    await filter(ago(42));
    assert.equal(await el('.tr-record').count(),0);
    await filter(ago(41));
    assert.equal(await el('.tr-record .tr-note').innerText(),'整轮改为康复');
    assert.equal(await el('.tr-record .pill').innerText(),'康复');
    assert.equal(await tr('compare-record').count(),0);
  });
}
