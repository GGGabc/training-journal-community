import assert from 'node:assert/strict';

export async function run({page:p,check,login,today}){
  await login(p);
  const click=s=>p.locator(s).click();
  const synced=()=>p.locator('#sync-label[data-state=synced]').waitFor();
  const submit=async()=>{await click('[data-editor] button[type=submit]');await synced()};
  async function decide(which){
    await click(`dialog button[value=${which}]`);
    // The close event resolves the app's confirmation promise asynchronously.
    await p.locator('dialog.restore-dialog').waitFor({state:'detached'});
  }
  const saved=async()=>{await synced();return p.evaluate(async()=> (await (await fetch('/api/fitness/state',{headers:{'X-Fitness-Workouts':'1'}})).json()).data)};
  await check('三个内置日模板仅含正式动作，另存并保留目标',async()=>{
    await click('[data-tr=templates]');
    // A hash change renders the page asynchronously. allTextContents does not wait.
    const headings=p.locator('.template-item h3');
    await headings.nth(2).waitFor({state:'visible'});
    const titles=await headings.allTextContents();
    assert.deepEqual(titles,['Day 1 · 胸＋三头','Day 2 · 背＋二头','Day 3 · 肩＋腿']);
    assert.deepEqual(await p.locator('.template-item').evaluateAll(items=>items.map(item=>item.querySelectorAll('dt').length)),[5,6,6]);
    await click('[data-adapt][data-preset="1"]');
    await p.fill('[data-editor] input[name=name]','背部日');
    await submit();
    const [t]=Object.values((await saved()).templates);
    assert.equal(t.targets[0][2].target,'4 组 × 15 次');
    assert.equal(t.targets[0][2].exercise,'窄距坐姿划船');
    assert.ok(t.targets[0].every(g=>g.phase==='formal'));
  });
  await check('新建日模板，同名保护与编辑后套用',async()=>{
    await click('[data-new]');
    await p.fill('[data-editor] input[name=name]','背部日');
    await p.fill('[data-slot="0"]','卧推\n推举');
    await submit();
    await p.locator('#toast',{hasText:'同名'}).waitFor();
    await p.fill('[data-editor] input[name=name]','推举日');
    await submit();
    const card=p.locator('.template-item').filter({hasText:'推举日'});
    await card.locator('[data-edit]').click();
    await p.fill('[data-slot="0"]','推举\n卧推');
    await submit();
    await card.locator('[data-apply]').click();
    assert.deepEqual((await saved()).dayPlans[today],['推举','卧推']);
    await click('[data-apply][data-preset="0"]');
    await decide('cancel');
    assert.deepEqual((await saved()).dayPlans[today],['推举','卧推']);
  });
  await check('提取当天模板、删除不影响排好的日期',async()=>{
    await click('[data-capture]');
    assert.equal(await p.inputValue('[data-slot="0"]'),'推举\n卧推');
    await click('[data-cancel]');
    await p.locator('.template-item').filter({hasText:'推举日'}).locator('[data-remove]').click();
    await decide('confirm');
    const d=await saved();
    assert.deepEqual(d.dayPlans[today],['推举','卧推']);
    assert.equal(Object.keys(d.templates).length,1);
  });
  await check('周模板重复生效，日期覆盖优先，重置后恢复默认',async()=>{
    await click('[data-kind=week]');
    await p.selectOption('[data-target]','repeat');
    await click('[data-apply][data-preset="0"]');
    const d=await saved();
    assert.deepEqual(d.plan[0],['卧推','坐姿划船']);
    assert.deepEqual(d.dayPlans[today],['推举','卧推']);
    await p.selectOption('[data-target]','week');
    await click('[data-reset]');
    await decide('confirm');
    await p.locator('[data-reset]').waitFor({state:'detached'});
    assert.equal((await saved()).dayPlans[today],undefined);
  });
  await check('指定跨年周只改 7 天，手动添加与移除保留其他日期',async()=>{
    await p.fill('[data-date]','2021-01-01');
    await p.locator('[data-date]').blur();
    await click('[data-apply][data-preset="0"]');
    const d=await saved();
    assert.deepEqual(Object.keys(d.dayPlans).sort(),['2020-12-28','2020-12-29','2020-12-30','2020-12-31','2021-01-01','2021-01-02','2021-01-03']);
    assert.deepEqual(d.dayPlans['2020-12-28'],['卧推','坐姿划船']);
    await click('[data-nav=me]:visible');
    await click('.settings-link[data-go=plan]');
    await p.fill('#add-action input','额外动作');
    await click('#add-action button');
    await synced();
    assert.ok((await saved()).dayPlans[today].includes('额外动作'));
    await click('#edit-order');
    await p.locator('[data-order=remove]').last().click();
    assert.ok(!(await saved()).dayPlans[today].includes('额外动作'));
    assert.deepEqual((await saved()).dayPlans['2020-12-28'],['卧推','坐姿划船']);
  });
}
