import assert from 'node:assert/strict';

export async function run({page:p,check,login}){
  // Fixed browser time keeps the test independent of the host's time zone and date.
  const at=iso=>p.clock.setFixedTime(new Date(iso));
  const wake=()=>p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  const form='[data-form=record] ';
  const click=s=>p.locator(s).click();
  const date=()=>p.textContent('.tr-date-line b');
  const synced=()=>p.locator('#sync-label[data-state=synced]').waitFor();
  await check('跨年零点仍属前一训练日，记录草稿',async()=>{
    await at('2027-01-01T00:59:59+08:00');
    await login(p);
    assert.equal(await date(),'2026-12-31');
    await click('[data-tr=switch]');
    await p.fill('[name=new-name]','跨日划船');
    await click('[data-form=new-exercise] button');
    await p.fill(form+'[name=kg]','12.5');
    await p.fill(form+'[name=reps]','12');
    await synced();
  });
  await check('凌晨一点跨日提示，保留数字并按旧日补录，不计时',async()=>{
    await at('2027-01-01T01:00:00+08:00');
    await wake();
    await p.locator('[data-tr=keep-day]').waitFor();
    assert.equal(await p.isDisabled(form+'button[type=submit]'),true);
    await click('[data-tr=keep-day]');
    assert.equal(await p.inputValue(form+'[name=kg]'),'12.5');
    await click(form+'button[type=submit]');
    await p.locator('.tr-set').waitFor();
    // setFixedTime changes the calendar, not performance.now(). The app
    // deliberately ignores a second tap for 450 ms after saving a set.
    const previousSave=await p.evaluate(()=>performance.now());
    assert.equal(await p.locator('[data-rest-bar]').count(),0);
    assert.equal(await date(),'2026-12-31');
    await synced();
    await p.waitForFunction(start=>performance.now()-start>=450,previousSave);
  });
  await check('无草稿时次日自动换日，计时仅针对当日训练',async()=>{
    await at('2027-01-02T01:00:01+08:00');await wake();
    await p.locator('button.tr-date-short',{hasText:'01/02'}).waitFor();
    assert.equal(await date(),'2027-01-02');
    await click('[data-tr=switch]');
    await p.fill('[name=new-name]','次日推举');
    await click('[data-form=new-exercise] button');
    await p.fill(form+'[name=reps]','10');
    await click(form+'button[type=submit]');
    await p.locator('[data-rest-bar] time',{hasText:'01:30'}).waitFor();
    await synced();
    await click('[data-rest-offset="15"]');
    assert.equal(await p.innerText('[data-rest-bar] time'),'01:45');
    await click('[data-rest-offset="-15"]');
    assert.equal(await p.innerText('[data-rest-bar] time'),'01:30');
  });
  await check('倒计时重开按截止时间恢复，前台到时提示',async()=>{
    await at('2027-01-02T01:01:01+08:00');
    await p.reload();
    await p.locator('[data-rest-bar] time',{hasText:'00:30'}).waitFor();
    await at('2027-01-02T01:01:32+08:00');await wake();
    await p.locator('#toast',{hasText:'休息结束'}).waitFor();
    assert.equal(await p.isVisible('[data-rest-bar]'),false);
  });
}
