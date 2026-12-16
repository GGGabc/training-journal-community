import assert from 'node:assert/strict';

export async function run({page:a,login,device,check}){
  const b=await device(390);
  const me=p=>p.click('[data-nav=me]:visible');
  const status=(p,value)=>p.locator(`#sync-label[data-state=${value}]`).waitFor({timeout:16000});
  const nickname=(p,name)=>p.locator('.person strong',{hasText:name}).waitFor({timeout:16000});
  async function edit(p,name){
    await p.click('[data-go=profile]');
    await p.fill('[name=nickname]',name);
    // The store notification can show the new name before the queued hashchange
    // finishes rendering the settings form. Wait for navigation itself too.
    await p.evaluate(()=>{
      window.profileReturned=false;
      const returned=()=>{
        if(location.hash!=='#me')return;
        window.removeEventListener('hashchange',returned);
        window.profileReturned=true;
      };
      window.addEventListener('hashchange',returned);
    });
    await p.click('#profile-form button');
    await p.waitForFunction(()=>window.profileReturned);
    await nickname(p,name);
  }
  await check('同账号两台手机自动拉取，未手动刷新',async()=>{
    await login(a);
    await login(b);
    await me(a);
    await me(b);
    await edit(a,'共同起点');
    await status(a,'synced');
    await nickname(b,'共同起点');
  });
  await check('离线记组，重新打开仍在，重连后另一台自动收到',async()=>{
    await b.waitForFunction(()=>!!navigator.serviceWorker.controller);
    await b.context().setOffline(true);
    await b.click('[data-nav=today]:visible');
    await b.click('[data-tr=switch]');
    await b.fill('[name=new-name]','手记划船');
    await b.click('[data-form=new-exercise] button');
    await b.fill('[data-form=record] [name=kg]','27.5');
    await b.fill('[data-form=record] [name=reps]','13');
    await b.click('[data-form=record] button[type=submit]');
    await status(b,'pending');
    await b.reload();
    await b.locator('.tr-set',{hasText:'27.5 kg × 13 次'}).waitFor();
    await b.context().setOffline(false);
    await status(b,'synced');
    await a.click('[data-nav=today]:visible');
    await a.locator('.tr-set',{hasText:'27.5 kg × 13 次'}).waitFor({timeout:16000});
    assert.equal(await a.locator('.tr-set').count(),1);
    await me(a);await me(b);
  });
  for(const choice of ['server','local']){
    await check('同一资料冲突，取消后采用'+(choice==='server'?'服务器':'本机')+'版本，保留其他改动',async()=>{
      const local='乙'+choice,remote='甲'+choice;
      const secs=choice==='server'?'123':'47';
      await b.context().setOffline(true);
      await edit(b,local);
      await b.fill('#rest-setting input',secs);
      await b.click('#rest-setting button');
      await b.locator('#toast.show',{hasText:'已保存休息时间'}).waitFor();
      assert.equal(await b.inputValue('#rest-setting input'),secs);
      await status(b,'pending');
      await edit(a,remote);
      await status(a,'synced');
      await b.context().setOffline(false);
      await status(b,'conflict');
      await b.click('#sync-label');
      const button=b.locator(`[data-resolve=${choice}]`);
      await button.click();
      await b.click('dialog button[value=cancel]');
      await b.locator('dialog.restore-dialog').waitFor({state:'detached'});
      await status(b,'conflict');
      await button.click();
      await b.click('dialog button[value=confirm]');
      await b.locator('dialog.restore-dialog').waitFor({state:'detached'});
      await status(b,'synced');
      await me(b);
      const expected=choice==='server'?remote:local;
      await nickname(b,expected);
      assert.equal(await b.inputValue('#rest-setting input'),secs);
      // A backgrounded phone pauses polling. Bring it into view without
      // refreshing or requesting a manual sync.
      await a.bringToFront();
      await a.waitForFunction(()=>!document.hidden);
      await nickname(a,expected);
      await a.waitForFunction(s=>document.querySelector('#rest-setting input')?.value===s,secs,{timeout:16000});
      await b.bringToFront();
    });
  }
}
