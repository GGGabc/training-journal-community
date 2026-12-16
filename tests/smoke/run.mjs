import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {dirname} from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';

const require=createRequire(import.meta.url);
const suites=['account','sync','planner','templates','journal','import','clock'];
const selected=process.argv.slice(2);
const names=selected.length ? selected : [...suites];
suites.push('interaction');
if(names.some(name=>!suites.includes(name)))throw Error('请选择场景 '+suites.join(' / '));
const accounts=Array.from({length:10},(_,i)=>({username:'sample'+String(i+1).padStart(2,'0'),password:randomBytes(20).toString('hex')}));
const python=process.env.PYTHON || 'python';
const channel=process.env.PLAYWRIGHT_CHANNEL || (process.platform==='win32'?'msedge':undefined);
const {chromium}=require(require.resolve('playwright',{paths:[dirname(fileURLToPath(import.meta.url)),dirname(process.execPath)]}));
const service=spawn(python,['-B','-X','utf8',fileURLToPath(new URL('./fixture.py',import.meta.url))],{
  stdio:['pipe','pipe','inherit'],windowsHide:true
});
const stopped=once(service,'exit');
service.stdin.on('error',()=>{});
service.stdin.write(JSON.stringify({accounts})+'\n');
let browser, success=0, failures=0;
async function scenario(name,url){
  const contexts=[], errors=[];
  const today=new Date(Date.now()+7*3600000).toISOString().slice(0,10);
  const primary=accounts[suites.indexOf(name)];
  let current='启动', count=0;
  async function device(width=375, colorScheme='light'){
    const ctx=await browser.newContext({viewport:{width,height:800},isMobile:true,hasTouch:true,colorScheme,locale:'zh-CN',timezoneId:'Asia/Shanghai'});
    contexts.push(ctx);
    const p=await ctx.newPage();
    p.setDefaultTimeout(10000);
    p.on('pageerror',e=>errors.push(e.message));
    return p;
  }
  async function login(p,user=primary){
    await p.goto(url);
    await p.fill('input[name=username]',user.username);
    await p.fill('input[name=password]',user.password);
    await p.click('.login-submit');
    await p.locator('.tr-exercise h2').waitFor();
    await p.locator('#sync-label[data-state=synced]').waitFor();
  }
  async function check(label,fn){
    current=label;
    await fn();
    assert.deepEqual(errors,[],'浏览器异常 '+errors.join(' / '));
    count++;success++;
    console.log(`  ✓ ${name} · ${label}`);
  }
  try{
    const suite=await import('./'+name+'.mjs');
    const page=await device(name==='planner'?320:375,['sync','journal','templates'].includes(name)?'dark':'light');
    await suite.run({page,login,check,today,url,device,primary,other:accounts[9]});
    assert.ok(count,'场景没有执行检查');
    assert.deepEqual(errors,[]);
  }catch(e){
    failures++;
    console.error(`  ✗ ${name} · ${current} 失败，该场景后续步骤未执行\n${String(e.stack||e).slice(0,1500)}`);
  }finally{
    for(const ctx of contexts)await ctx.close();
  }
}
async function origin(){
  const lines=createInterface({input:service.stdout});
  let timeout;
  try{
    const line=await Promise.race([
      once(lines,'line').then(([line])=>line),
      stopped.then(code=>{throw Error('测试服务未能启动 '+code)}),
      new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('等待测试服务超时')),45000)})
    ]);
    assert.match(line,/^http:\/\/127\.0\.0\.1:\d+$/);
    return line+'/fitness/';
  }finally{clearTimeout(timeout);lines.close()}
}
try{
  const url=await origin();
  browser=await chromium.launch({channel,headless:true,args:['--no-proxy-server']});
  console.log(`本机临时数据库 · ${channel||'chromium'} ${browser.version()}`);
  for(const name of names)await scenario(name,url);
  console.log(`冒烟检查通过 ${success} 项，${names.length-failures}/${names.length} 个场景完整通过`);
  if(failures)process.exitCode=1;
}finally{
  service.stdin.end();
  await browser?.close();
  const [code]=await stopped;
  if(code!==0)process.exitCode=1;
}
