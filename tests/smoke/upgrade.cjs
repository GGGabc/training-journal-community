const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(require.resolve('playwright',{paths:[__dirname,path.dirname(process.execPath)]}));

const current = path.resolve(__dirname, '../..');
const from = process.argv[2] || 'v1.1.0';
const releases = {
  'v1.1.0':['a963f77d289311bf3c152f2f8de152ff7396ed41','sessions1','training-journal-sessions-v1'],
  'v1.2.0':['62081613a52a678a5859687a2c615ebf8fd6aaa9','workout120','training-journal-workout-v1.2.0']
};
assert(Object.hasOwn(releases,from));
const [baseline,oldWorker,oldCache]=releases[from];
const offlineEdit=from==='v1.2.0';
const cacheName = fs.readFileSync(path.join(current,'dist','sw.js'),'utf8')
  .match(/const VERSION\s*=\s*['"]([^'"]+)['"]/)[1];
const newWorker = fs.readFileSync(path.join(current,'dist','app.js'),'utf8')
  .match(/sw\.js\?v=([\w.-]+)/)[1];
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'fitness-upgrade-'));
const python = process.env.PYTHON || 'python';
const db = path.join(temp, 'test.sqlite3');
const accounts = Array.from({length:10}, (_, i) => ({
  username: 'sample' + String(i + 1).padStart(2, '0'), password: randomBytes(20).toString('hex')
}));
const pause = n => new Promise(resolve => setTimeout(resolve, n));
let server, browser, origin, stage = 'extracting previous release';

function prepare() {
  // Only use the reviewed commit, never a password sheet or a local runtime archive.
  const archive = spawnSync('git', ['archive','--format=tar',baseline,'--','dist','server/serve.py',
    'server/accounts.py','server/account-login.html','server/entry-qr.png'], {cwd:current,maxBuffer:16*1024*1024});
  assert.equal(archive.status,0,'请先确认本地 Git 包含 '+from+' 的提交');
  const extracted = spawnSync('tar',['-xf','-','-C',temp],{input:archive.stdout});
  assert.equal(extracted.status,0,'无法解包旧版本');
  assert(fs.readFileSync(path.join(temp,'dist','sw.js'),'utf8').includes(oldCache));
  assert.notEqual(newWorker,oldWorker);
  assert.notEqual(cacheName,oldCache);
  const provision = spawnSync(python, ['-B', path.join(temp, 'server', 'serve.py'), '--database', db, '--provision-accounts'], {input:JSON.stringify({accounts})});
  assert.equal(provision.status, 0);
}
async function stopServer() {
  if (server && server.exitCode === null && !server.signalCode) {
    const done = once(server, 'exit');
    server.kill();
    await done;
  }
  server = null;
}
async function startServer(dir, port) {
  server = spawn(python, ['-B', path.join(dir,'server','serve.py'), '--database',db,'--host','127.0.0.1','--port',String(port)],
    {stdio:'ignore',env:{...process.env, FITNESS_PUBLIC_ORIGIN:origin},windowsHide:true});
  for (let attempt=0; attempt<60; attempt++) {
    if (server.exitCode !== null) throw Error('test server exited ('+server.exitCode+')');
    try { if ((await fetch(origin+'/fitness/')).ok) return; } catch { /* Server startup. */ }
    await pause(100);
  }
  throw Error('local test server did not start');
}
async function controlled(page, version) {
  await page.waitForFunction(v => navigator.serviceWorker.controller?.scriptURL.endsWith('/sw.js?v='+v), version).catch(async error=>{
    const state=await page.evaluate(async()=>{
      const reg=await navigator.serviceWorker.getRegistration();
      return {active:reg?.active?.scriptURL,installing:reg?.installing?.scriptURL,controller:navigator.serviceWorker.controller?.scriptURL,
        caches:await caches.keys(),scripts:[...document.scripts].map(s=>s.src)};
    });
    throw new Error(JSON.stringify(state)+' '+error.message);
  });
  const cachesOnDevice = await page.evaluate(() => caches.keys());
  assert(cachesOnDevice.includes('fitness-device-shell-'+(version===newWorker?cacheName:oldCache)));
  return cachesOnDevice;
}
async function recordSet(page, kg, reps) {
  const form=page.locator('[data-form=record]');
  await form.locator('[name=kg]').fill(String(kg));
  await form.locator('[name=reps]').fill(String(reps));
  await form.locator('button[type=submit]').click();
  await page.locator('.tr-set').filter({hasText:kg+' kg × '+reps+' 次'}).waitFor();
}
async function checkWorkout(page, day) {
  await page.locator('.tr-exercise h2').waitFor();
  assert.equal(await page.locator('.tr-exercise h2').innerText(),'坐姿哑铃推肩');
  const chips=await page.locator('.tr-plan-strip .tr-chip').allTextContents();
  assert.deepEqual(chips,['坐姿哑铃推肩','哑铃飞鸟','蝴蝶机反向飞鸟','哑铃高脚杯深蹲','保加利亚单腿蹲','站姿提踵']);
  const best=page.locator('.tr-personal-best');
  assert.equal(await best.locator('time').textContent(),day);
  assert.match(await best.locator('.tr-best-count').textContent(),/共\s*2\s*组/);
  const rows=await best.locator('.tr-best-sets > li').allTextContents();
  assert.equal(rows.length,2);
  assert.match(rows[0],/第\s*1\s*组\s*12\.5 kg × 12 次/);
  assert.match(rows[1],/第\s*2\s*组\s*15 kg × 8 次/);
  assert.equal(await page.locator('.tr-set').count(),2);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
}
async function checkFly(page) {
  await page.locator('.tr-chip').filter({hasText:'哑铃飞鸟'}).click();
  const goals=page.locator('.tr-exercise-goals');
  assert.equal(await goals.locator('li').count(),1);
  assert.doesNotMatch(await goals.textContent(),/热身|顶峰停/);
  assert.match(await goals.textContent(),/4\s*组.*15\s*[+＋]\s*20/);
  assert.match(await goals.textContent(),/两个重量/);
  await page.locator('.tr-chip').filter({hasText:'坐姿哑铃推肩'}).click();
  await page.locator('[data-tr=resume]').click();
}
async function verify() {
  prepare();
  const probe = net.createServer();
  probe.listen(0,'127.0.0.1');
  await once(probe,'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  origin = 'http://127.0.0.1:'+port;
  const url=origin+'/fitness/';
  await startServer(temp,port);
  browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || (process.platform==='win32'?'msedge':undefined),headless:true,args:['--no-proxy-server']});
  const context = await browser.newContext({viewport:{width:360,height:780},isMobile:true,hasTouch:true,locale:'zh-CN'});
  let page = await context.newPage();
  stage='old login and training';
  await page.goto(url);
  await page.locator('[name=username]').fill(accounts[0].username);
  await page.locator('[name=password]').fill(accounts[0].password);
  await page.locator('button[type=submit]').click();
  await page.locator('.tr-exercise h2').waitFor();
  await controlled(page,oldWorker);
  const day=await page.locator('.tr-date-line b').textContent();
  await page.locator('[data-tr=templates]').click();
  await page.locator('[data-apply][data-preset="2"]').click();
  await page.locator('[data-back]').click();
  await page.getByRole('heading',{name:'坐姿哑铃推肩',exact:true}).waitFor();
  await recordSet(page,12.5,12);
  if (offlineEdit) {
    await page.locator('#sync-label[data-state=synced]').waitFor();
    await context.setOffline(true);
  }
  await pause(500); // Previous release ignores consecutive taps within 450 ms.
  await recordSet(page,15,8);
  if (offlineEdit) {
    await page.locator('#sync-label[data-state=pending]').waitFor();
    await page.click('[data-tr=import]');
    await page.fill('#import-source','卧推 -10kg×15');
    await page.click('[data-act=parse]');
    assert.equal(await page.isEnabled('[data-act=commit]'),true);
    await page.click('[data-act=back]');
    const response=await fetch(origin+'/api/fitness/state',{headers:{
      Cookie:(await context.cookies()).map(c=>c.name+'='+c.value).join('; '),
      'X-Fitness-Workouts':'1'
    }});
    assert.equal(response.status,200,'checking the previous server while phone is offline');
    assert.equal((await response.json()).data.segments[0].sets.length,1);
  } else await page.waitForFunction(async selectedDay=>{
    const {data}=await (await fetch('/api/fitness/state')).json();
    return data?.segments?.[0]?.sets?.length===2 &&
      data.dayTargets[selectedDay].filter(g=>g?.phase==='formal').length===6;
  },day);
  await page.close();
  await stopServer();
  stage='online reopen after upgrade';
  await startServer(current,port);
  await context.setOffline(false);
  context.on('requestfailed',req=>{
    if(req.failure()?.errorText!=='net::ERR_INTERNET_DISCONNECTED')console.error('request failed',req.url(),req.failure()?.errorText);
  });
  context.on('response',res=>{if(res.status()>=400)console.error('status',res.status(),res.url())});
  page=await context.newPage();
  await page.goto(url);
  await checkWorkout(page,day);
  await controlled(page,newWorker);
  await page.waitForFunction(async selectedDay=>{
    const {data}=await (await fetch('/api/fitness/state')).json();
    return data?.segments?.length===1 && data.segments[0].sets.length===2 &&
      data.segments[0].sets[1].kg===15 && data.dayTargets[selectedDay]?.length===6;
  },day);
  await page.waitForFunction(async previous => {
    if ((await navigator.serviceWorker.getRegistration())?.active?.state !== 'activated') return false;
    return !(await caches.keys()).includes('fitness-device-shell-'+previous);
  },oldCache,{timeout:8000}).catch(async err=>{
    const detail = await page.evaluate(async () => Promise.all((await caches.keys()).map(async name => [name,(await (await caches.open(name)).keys()).map(k=>new URL(k.url).pathname)])));
    throw Error('Old caches after activation '+JSON.stringify(detail)+' '+err.message);
  });
  await checkFly(page);
  await page.close();
  await stopServer();
  stage='offline reopen, cache and all three templates';
  page=await context.newPage();
  // Block traffic and signal a disconnected network to the renderer. Chromium
  // can swap renderers between about:blank and the first real document.
  await context.setOffline(true);
  const network=await context.newCDPSession(page);
  await network.send('Network.enable');
  const offline={offline:true,latency:0,downloadThroughput:0,uploadThroughput:0,connectionType:'none'};
  await network.send('Network.overrideNetworkState',offline);
  await page.goto(url);
  await network.send('Network.overrideNetworkState',offline);
  await page.waitForFunction(()=>!navigator.onLine);
  assert.equal(await page.evaluate(async()=>{
    try{await fetch('/fitness/session',{cache:'no-store'});return true}catch{return false}
  }),false,'offline reopen must not reach the session service');
  await checkWorkout(page,day);
  await controlled(page,newWorker);
  await checkFly(page);
  await page.locator('[data-tr=import]').click();
  const source=page.locator('#import-source');
  assert.equal(await source.inputValue(),'');
  assert.equal((await source.getAttribute('placeholder')) || '','');
  if(offlineEdit){
    await page.click('[data-act=restore]');
    assert.equal(await source.inputValue(),'卧推 -10kg×15');
    assert.ok(await page.isDisabled('[data-act=commit]'));
    assert.match(await page.innerText('[data-results]'),/负数/);
  }
  await page.locator('[data-act=back]').click();
  await page.locator('[data-tr=templates]').click();
  for (const title of ['Day 1 · 胸＋三头','Day 2 · 背＋二头','Day 3 · 肩＋腿']) {
    await page.getByRole('heading',{name:title,exact:true}).waitFor();
  }
  assert.equal(await page.evaluate(() => navigator.onLine),false);
  await network.detach();
  console.log('Verified '+from+' -> '+newWorker+', both sets and all templates after offline reopen. Pending offline edit: '+offlineEdit);
}
verify().catch(error=>{console.error(stage,error);process.exitCode=1}).finally(async()=>{
  await browser?.close();
  await stopServer();
  if (path.dirname(path.resolve(temp))===path.resolve(os.tmpdir()) && path.basename(temp).startsWith('fitness-upgrade-')) {
    fs.rmSync(temp,{recursive:true,force:true});
  }
});
