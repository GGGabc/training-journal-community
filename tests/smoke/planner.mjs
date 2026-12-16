import assert from 'node:assert/strict';

export async function run({page:p,login,check}){
  async function checkWidth(name){
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' horizontal overflow');
    assert.ok(await p.locator('dialog[open]').evaluateAll(dialogs=>dialogs.every(d=>d.scrollWidth<=d.clientWidth)),name+' modal overflow');
  }
  let weekday;
  await login(p);
  const click=s=>p.locator(s).click(), fill=(s,v)=>p.locator(s).fill(String(v));
  const confirm=async()=>{
    await click('dialog [value=confirm]');
    await p.locator('dialog.restore-dialog').waitFor({state:'detached'});
  }, wait=s=>p.locator(s).waitFor();
  const read=()=>p.evaluate(async()=> (await (await fetch('/api/fitness/state',{cache:'no-store',headers:{'X-Fitness-Workouts':'1'}})).json()).data);
  await check('320px 本周概览、默认组间休息',async()=>{
    await click('[data-nav=me]:visible');await wait('.week-totals');await checkWidth('me');
    await fill('#rest-setting input',80);await click('#rest-setting button');
  });
  await check('身体指标新增与修改',async()=>{
    await click('[data-go=measurements]');
    await fill('[name=fat]',101);
    assert.equal(await p.locator('#measure-form').evaluate(f=>f.checkValidity()),false);
    await fill('[name=weight]',65.5);await fill('[name=fat]',17.6);await click('#measure-form button');
    await wait('[data-load]');await checkWidth('measure');
    await click('[data-load]');await fill('[name=arm]',30);await click('#measure-form button');
    await p.getByText('30 cm',{exact:true}).waitFor();await click('[data-back]');
  });
  await check('每周计划、日模板、双重量目标和排序',async()=>{
    await click('.settings-link[data-go=plan]');await click('[data-repeat=yes]');
    weekday=Number(await p.locator('[data-day][aria-pressed=true]').getAttribute('data-day'));
    await p.selectOption('#day-template select','2');await click('#day-template button');
    await wait('[data-plan-goal="5"]');await checkWidth('repeat');
    await click('[data-plan-goal="1"]');await wait('dialog.goal-dialog');await checkWidth('goal');
    assert.equal(await p.inputValue('dialog [name=extra]'),'20');
    await fill('dialog [name=kg]',12.5);await fill('dialog [name=rest]',110);await fill('dialog [name=sets]',1);await click('dialog button[type=submit]');
    await click('#edit-order');await click('[data-order=up][data-index="1"]');await click('#edit-order');await click('[data-repeat=no]');
    assert.match(await p.locator('[data-plan-goal="0"]').innerText(),/12.5 kg/);await checkWidth('this-week');
  });
  await check('保存本周为周模板，独立修改休息秒数',async()=>{
    await click('#save-week');await fill('[data-editor] [name=name]','本周肩腿');
    await click(`[data-goals="${weekday}"] [data-goal="0"]`);assert.equal(await p.inputValue('dialog [name=rest]'),'110');
    await fill('dialog [name=rest]',75);await click('dialog button[type=submit]');await checkWidth('editor');
    await click('[data-editor] button[type=submit]');await p.getByRole('heading',{name:'本周肩腿'}).waitFor();
    await wait('#sync-label[data-state=synced]');
    assert.equal(Object.values((await read()).templates)[0]?.targets[weekday][0].restSeconds,75);
    await click('[data-back]');
  });
  await check('临时调课、恢复每周重复安排',async()=>{
    const to=(weekday+1)%7;
    await p.selectOption('#shift-day select',String(to));await click('#shift-day button');await confirm();
    await wait(`[data-day="${to}"][aria-pressed=true]`);await click(`[data-day="${weekday}"]`);
    assert.equal(await p.locator('[data-plan-goal]').count(),0);
    await click('#restore-repeat');await confirm();await wait('[data-plan-goal="5"]');
  });
  await check('目标重量、双重量记组、跳过休息、结束和周统计',async()=>{
    await click('[data-nav=today]:visible');
    await p.getByRole('heading',{name:'哑铃飞鸟',exact:true}).waitFor();
    const f='[data-form=record] ';assert.equal(await p.inputValue(f+'[name=kg]'),'12.5');
    await fill(f+'[name=reps]',15);await fill(f+'[name=secondKg]',7.5);await fill(f+'[name=secondReps]',20);
    await click(f+'button[type=submit]');await wait('[data-rest-bar] time');
    assert.match(await p.innerText('[data-rest-bar] time'),/^01:[45]\d$/);await checkWidth('actual');
    await click('[data-rest-offset="0"]');await click('[data-tr=finish]');await click('[data-tr=confirm-finish]');
    await click('[data-nav=me]:visible');await p.waitForFunction(()=>document.querySelector('.week-totals div:last-child b')?.innerText==='1');
    await p.waitForFunction(async()=>Object.values((await (await fetch('/api/fitness/state')).json()).data?.workouts||{})[0]?.endedAt);
    await wait('#sync-label[data-state=synced]');
    const d=await read();assert.equal(d.weekTargets[weekday][0].restSeconds,110);
    assert.ok(Object.values(d.workouts)[0]?.endedAt,'服务器必须保存本轮结束时间');
    assert.equal(Object.keys(d.templates).length,1,'必须保留周模板');
    assert.equal(d.segments.length,1,'服务器必须保存训练轮次');
    assert.equal(Object.values(d.templates)[0].targets[weekday][0].restSeconds,75);
    assert.equal(d.segments[0].sets[0].second.kg,7.5);assert.equal(Object.values(d.measurements)[0].arm,30);assert.equal(d.preferences.restSeconds,80);
  });
  await check('离线重开，删除身体指标',async()=>{
    await p.waitForFunction(()=>!!navigator.serviceWorker.controller);await p.context().setOffline(true);await p.reload();
    await wait('.week-totals');await click('[data-go=measurements]');await wait('[data-load]');
    await click('[data-delete]');await confirm();await p.waitForFunction(()=>!document.querySelector('[data-load]'));
  });
}
