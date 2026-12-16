import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

export async function run({page:p,login,check,url,primary,other}){
  const click=s=>p.locator(s).click();
  const sync=()=>p.locator('#sync-label[data-state=synced]').waitFor();
  const me=()=>click('[data-nav=me]:visible');
  const accept=()=>click('dialog button[value=confirm]');
  const profile=async name=>{
    await me();
    await click('[data-go=profile]');
    await p.fill('[name=nickname]',name);
    await click('#profile-form button');
    await p.locator('.person strong',{hasText:name}).waitFor();
    await sync();
  };
  await check('登录门禁、密码显隐及错误提示',async()=>{
    await p.goto(url);
    assert.equal(await p.locator('#android-install a').getAttribute('href'),'/fitness/android/training-journal.apk');
    assert.equal(await p.locator('[data-nav]').count(),0);
    await p.fill('[name=username]',primary.username);
    await p.fill('[name=password]','invalid-test-value');
    await click('.login-reveal');
    assert.equal(await p.locator('[name=password]').getAttribute('type'),'text');
    await click('.login-reveal');
    assert.equal(await p.locator('[name=password]').getAttribute('type'),'password');
    await click('.login-submit');
    await p.locator('.login-message.is-error',{hasText:'不正确'}).waitFor();
    assert.equal((await p.request.get(url+'session')).status(),401);
  });
  await check('登录后修改昵称，刷新保持账号与资料',async()=>{
    await login(p);
    await profile('甲的手记');
    await p.reload();
    await p.locator('.person strong',{hasText:'甲的手记'}).waitFor();
  });
  await check('安装说明、离线包已就绪、APK 下载与仓库签名文件一致',async()=>{
    await click('[data-go=install]');
    await p.locator('#offline-note',{hasText:'已缓存'}).waitFor();
    assert.match(await p.innerText('#content'),/iPhone/);
    const [file]=await Promise.all([p.waitForEvent('download'),click('#content a[download]')]);
    assert.equal(file.suggestedFilename(),'training-journal.apk');
    const apk=await readFile(new URL('../../downloads/training-journal.apk',import.meta.url));
    assert.ok(apk.equals(await readFile(await file.path())));
  });
  await check('设备同步状态、手动同步、自定义地址校验与记忆',async()=>{
    await click('#sync-label');
    await click('#do-sync');
    await p.locator('[data-sync-status]',{hasText:'已同步'}).waitFor();
    await click('details > summary');
    const field=p.locator('input[name=address]');
    await field.fill('http://example.invalid/');
    await click('details form button');
    assert.equal(await field.evaluate(el=>el.checkValidity()),false);
    await field.fill('https://example.invalid/');
    await click('details form button');
    await p.reload();
    await click('details > summary');
    assert.equal(await field.inputValue(),'https://example.invalid/fitness/');
    assert.equal(new URL(p.url()).origin,new URL(url).origin);
  });
  let json;
  const upload=async raw=>p.setInputFiles('#backup-file',{name:'test.json',mimeType:'application/json',buffer:raw});
  await check('导出备份保留当前账号和资料，不含密码',async()=>{
    await me();
    await click('[data-go=backup]');
    const [file]=await Promise.all([p.waitForEvent('download'),click('#export')]);
    json=await readFile(await file.path());
    const backup=JSON.parse(json);
    assert.equal(backup.username,primary.username);
    assert.equal(backup.data.profile.name,'甲的手记');
    assert.equal(backup.server,new URL(url).origin);
    assert.ok(!json.includes(primary.password));
  });
  await check('损坏文件、取消恢复、确认恢复与刷新核对',async()=>{
    await profile('稍后恢复');
    await click('[data-go=backup]');
    await upload(Buffer.from('{'));
    await p.locator('#toast',{hasText:'无法读取'}).waitFor();
    await upload(json);
    await click('dialog [value=cancel]');
    await me();
    await p.locator('.person strong',{hasText:'稍后恢复'}).waitFor();
    await click('[data-go=backup]');
    await upload(json);
    await accept();
    await p.locator('#toast',{hasText:'备份已恢复'}).waitFor();
    await sync();
    await p.reload();
    await me();
    await p.locator('.person strong',{hasText:'甲的手记'}).waitFor();
  });
  await check('取消退出、退出后锁定、换账号拒绝跨账号恢复',async()=>{
    await click('#sign-out');
    await click('dialog [value=cancel]');
    await click('#sign-out');
    await accept();
    await p.locator('.login-form').waitFor();
    assert.equal((await p.request.get(url+'session')).status(),401);
    await login(p,other);
    await me();
    assert.equal(await p.innerText('.person strong'),'我');
    await click('[data-go=backup]');
    await upload(json);
    await accept();
    await p.locator('#toast',{hasText:'当前账号'}).waitFor();
    await me();
    assert.equal(await p.innerText('.person strong'),'我');
  });
  await check('离线退出立即锁定，重连后回到登录',async()=>{
    await p.context().setOffline(true);
    await click('#sign-out');
    await accept();
    await p.getByText('重新连接',{exact:true}).waitFor();
    assert.equal(await p.locator('.person').count(),0);
    await p.context().setOffline(false);
    await p.locator('.login-form').waitFor();
    assert.equal((await p.request.get(url+'session')).status(),401);
  });
}
