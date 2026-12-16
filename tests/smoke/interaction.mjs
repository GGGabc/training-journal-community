import assert from 'node:assert/strict';

export async function run({page:p,check,login}){
  await login(p);
  await check('尚未同步的记组在重连时不应关闭用户已打开的更多操作',async()=>{
    // Start with an existing profile, so the sync reconciles an existing server snapshot.
    await p.click('[data-nav=me]:visible');
    await p.click('[data-go=profile]');
    await p.fill('[name=nickname]','已有资料');
    await p.click('#profile-form button');
    await p.locator('#sync-label[data-state=synced]').waitFor();
    await p.click('[data-nav=today]:visible');
    await p.context().setOffline(true);
    await p.click('[data-tr=switch]');
    await p.fill('[name=new-name]','临时划船');
    await p.click('[data-form=new-exercise] button');
    await p.fill('[data-form=record] [name=reps]','12');
    await p.click('[data-form=record] button[type=submit]');
    await p.locator('#sync-label[data-state=pending]').waitFor();
    await p.click('.tr-more summary');
    assert.equal(await p.isVisible('[data-tr=remove-action]'),true);
    await p.context().setOffline(false);
    await p.locator('#sync-label[data-state=synced]').waitFor();
    await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    assert.equal(await p.locator('.tr-set').count(),1,'已保存的组必须保留');
    assert.equal(await p.isVisible('[data-tr=remove-action]'),true,'同一动作同步完成后菜单被关闭');
  });
}
