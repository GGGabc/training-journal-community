import {createStore, planForDate, preferredServer, saveServer, trainingRow} from './store.js?v=sessions1';
import {renderToday, renderHistory, focusImportedSegment} from './training.js?v=sessions1';
import {renderImport} from './importer.js?v=sessions1';
import {renderLogin} from './login.js?v=sessions1';
import {renderTemplates, openTemplateScope} from './templates.js?v=sessions1';
const root = document.querySelector('#content');
const statusButton = document.querySelector('#sync-label');
const toastBox = document.querySelector('#toast');
const weekdays = ['一','二','三','四','五','六','日'];
const paths = {
  today:'<path d="m7 7 10 10M3 8l5-5m8 18 5-5M2 5l3-3m14 20 3-3M4 11l7-7m2 16 7-7"/>',
  history:'<path d="M3 11a9 9 0 1 1 2.5 7M3 4v7h7m2-4v6l4 2"/>',
  me:'<circle cx="12" cy="8" r="3.5"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  plan:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 5h3"/>',
  templates:'<rect x="8" y="7" width="12" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h2m3-7h6m-6 4h4"/>',
  sync:'<path d="M3 12a8 8 0 0 1 14-5l3 3m0-6v6h-6m7 2a8 8 0 0 1-14 5l-3-3m0 6v-6h6"/>',
  device:'<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 18h4"/>',
  check:'<path d="m4 12 5 5L20 6"/>', save:'<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>',
  up:'<path d="m6 14 6-6 6 6"/>', down:'<path d="m6 10 6 6 6-6"/>',
  remove:'<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 10v7m4-7v7"/>'
};
const icon = name => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${paths[name] || ''}</svg>`;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => globalThis.crypto.randomUUID?.() || [...crypto.getRandomValues(new Uint8Array(16))].map(n=>n.toString(16).padStart(2,'0')).join('');
const trainingDay = (when = new Date()) => new Date(new Date(when).getTime() + 7*3600000).toISOString().slice(0,10);
const dayIndex = day => (new Date(day+'T12:00:00Z').getUTCDay()+6)%7;
const titles = {today:'今日训练',history:'历史',me:'我的',import:'粘贴导入',plan:'每周计划',templates:'训练模板',sync:'设备与同步',backup:'数据备份',profile:'个人资料',install:'添加到主屏幕'};
const statusNames={synced:'已同步',pending:'待同步',conflict:'同步冲突',syncing:'同步中',error:'同步异常'};
const authKey='training-journal.session.v2',logoutKey='training-journal.logout.v2';
let userSession=null,checkId=0,conflictShown=false,loginVisible=false;
const accountHost=['/fitness/','/fitness/index.html'].includes(location.pathname);
if(/^#pair=/.test(location.hash)||new URLSearchParams(location.search).has('pair'))history.replaceState(null,'',location.pathname);
let activeDay = trainingDay(), selectedDay = dayIndex(activeDay), editingOrder = false, lastPage = '', toastTimer;
let installPrompt = null, store, lastData, needsRender=false;
function toast(message) {
  clearTimeout(toastTimer);
  toastBox.textContent = message;
  toastBox.classList.add('show');
  toastTimer=setTimeout(()=>toastBox.classList.remove('show'),3400);
}
function currentPage() {
  const key=location.hash.slice(1);
  return Object.hasOwn(titles,key) ? key : 'today';
}
function go(key) {
  if(key==='mine'||key==='profile-home') key='me';
  if(!Object.hasOwn(titles,key)) return;
  if(currentPage()===key) render(); else location.hash=key;
}
function openTemplates(kind='day',day=activeDay){
  openTemplateScope(kind,day,currentPage());
  go('templates');
}
function updateStatus() {
  if(!store)return;
  const info=store.getSyncInfo(),{status}=info;
  statusButton.dataset.state=status;
  statusButton.innerHTML=icon(status==='local'?'device':status==='synced'?'check':'sync')+esc(statusNames[status]||'本机保存');
  const panel=root.querySelector('[data-sync-status]');
  if(panel){
    panel.textContent=statusNames[status];
    root.querySelector('[data-sync-message]').textContent=info.message;
  }
}
function storeUpdated() {
  if(!store)return;
  updateStatus();
  if(currentPage()==='sync'&&conflictShown!==(store.getSyncInfo().status==='conflict')){render();return}
  if(store.data!==lastData){
    needsRender=true;
    if(!root.contains(document.activeElement) || !document.activeElement.matches('input,textarea,select,[contenteditable=true]')) {
      queueMicrotask(()=>{if(needsRender)render()});
    }
  }
}
const navLabels=[['today','今日'],['history','历史'],['me','我的']];
for(const nav of document.querySelectorAll('nav')) {
  nav.innerHTML=navLabels.map(([key,label])=>`<a href="#${key}" data-nav="${key}">${icon(key)}<span>${label}</span></a>`).join('');
}
statusButton.addEventListener('click',()=>go('sync'));
function heading(title,back='me') {
  return `<header class="page-heading"><h1>${esc(title)}</h1><button class="ghost" data-go="${back}">返回${back==='me'?'我的':'今日'}</button></header>`;
}
function link(key,title,value,glyph) {
  return `<button class="settings-link" data-go="${key}">${icon(glyph)}<span>${esc(title)}</span><span class="tail">${esc(value)}</span></button>`;
}
function baseEvents() {
  root.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>b.dataset.go==='templates'?openTemplates():go(b.dataset.go));
}
function renderMine() {
  const d=store.data, name=d.profile.name||'我的训练';
  const num=d.plan.filter((names,i)=>trainingRow(names,d.weekTargets[i]).names.length).length;
  root.innerHTML=`<div class="narrow"><header class="page-heading"><h1>我的</h1></header>
    <section class="card"><div class="person"><span class="avatar" aria-hidden="true">${esc([...name][0])}</span><div><small class="muted">登录账号 · ${esc(store.username)}</small><strong>${esc(name)}</strong></div><button class="ghost" style="margin-left:auto" data-go="profile">编辑</button></div></section>
    <section class="card"><h2>训练设置</h2>${link('plan','每周训练计划',num?'已安排 '+num+' 天':'安排每天的动作','plan')}${link('templates','训练模板','日模板 / 周模板','templates')}<div class="list-row"><span>训练日换日</span><small class="muted">UTC+8 · 凌晨 1:00</small></div></section>
    <section class="card"><h2>我的设备</h2>${link('sync','设备与同步',statusNames[store.getSyncInfo().status],'sync')}${link('backup','数据备份','导出 / 恢复','save')}${link('install','添加到主屏幕','iPhone / 安卓','device')}</section><button id="sign-out" class="ghost">退出或切换账号</button></div>`;
  root.querySelector('#sign-out').onclick=signOut;
  baseEvents();
}
function renderProfile() {
  root.innerHTML=`<div class="narrow">${heading('个人资料')}<form id="profile-form" class="card stack"><label class="field">昵称<input name="nickname" maxlength="48" required autocomplete="nickname" value="${esc(store.data.profile.name)}"></label><p class="muted">修改昵称会保留原来的训练计划和记录。</p><button class="primary" type="submit">保存昵称</button></form></div>`;
  baseEvents();
  root.querySelector('form').onsubmit=e=>{
    e.preventDefault();
    const name=e.target.elements.nickname.value.trim();
    if(!name){toast('请输入昵称');return}
    if(store.change(d=>{d.profile.name=name})){toast('昵称已保存');go('me')}
  };
}
function renderPlan() {
  const d=store.data, schedule=d.plan.map((names,i)=>trainingRow(names,d.weekTargets[i]));
  const list=schedule[selectedDay].names;
  const week=weekdays.map((n,i)=>`<button data-day="${i}" aria-label="周${n}，${schedule[i].names.length} 个动作" aria-pressed="${i===selectedDay}"><strong>${n}</strong><span class="day-count">${schedule[i].names.length?schedule[i].names.length+'项':'休'}</span></button>`).join('');
  const action=(key,title,idx,glyph,disabled=false)=>`<button class="icon-action" data-order="${key}" data-index="${idx}" aria-label="${title}${esc(list[idx])}" ${disabled?'disabled':''}>${icon(glyph)}</button>`;
  const items=list.map((n,i)=>`<li><span class="sequence"><b>${String(i+1).padStart(2,'0')}</b>${esc(n)}</span>${editingOrder?'<div class="row">'+action('up','上移',i,'up',i===0)+action('down','下移',i,'down',i===list.length-1)+action('remove','移除',i,'remove')+'</div>':''}</li>`).join('');
  root.innerHTML=`<div class="narrow">${heading('每周计划')}<section class="card stack"><div class="week-strip" role="group" aria-label="选择星期">${week}</div>
    <div class="between"><h2>周${weekdays[selectedDay]}的动作</h2>${list.length?`<button class="ghost" id="edit-order">${editingOrder?'完成编辑':'编辑顺序'}</button>`:''}</div>
    ${items?`<ol class="plan-list">${items}</ol>`:'<p class="empty">当天未安排动作，可以留作休息日。</p>'}
    <form class="inline-form"><label class="field">添加动作<input name="exercise" maxlength="80" required list="known-exercises" placeholder="输入动作名称或选择常用动作" autocomplete="off"></label><datalist id="known-exercises">${d.exercises.map(n=>`<option value="${esc(n)}"></option>`).join('')}</datalist><button class="primary">添加到周${weekdays[selectedDay]}</button></form>
    <p class="muted small">每周重复这份安排。实际完成的组在「今日」记录。</p><button type="button" class="secondary" id="week-templates">使用周模板</button></section></div>`;
  baseEvents();
  root.querySelector('#week-templates').onclick=()=>openTemplates('week',activeDay);
  root.querySelectorAll('[data-day]').forEach(b=>b.onclick=()=>{selectedDay=Number(b.dataset.day);editingOrder=false;render()});
  const edit=root.querySelector('#edit-order');if(edit)edit.onclick=()=>{editingOrder=!editingOrder;render()};
  root.querySelector('form').onsubmit=e=>{
    e.preventDefault();const n=e.target.elements.exercise.value.trim();if(!n){toast('请输入动作名称');return}
    if(store.change(data=>{data.plan[selectedDay].push(n);if(!data.exercises.includes(n))data.exercises.push(n)})){render();toast('已添加到周'+weekdays[selectedDay])}
  };
  root.querySelectorAll('[data-order]').forEach(b=>b.onclick=()=>{
    const position=Number(b.dataset.index),key=b.dataset.order;
    if(store.change(data=>{
      const rows=data.plan[selectedDay], goals=data.weekTargets[selectedDay];
      const {indices}=trainingRow(rows,goals);
      const idx=indices[position];
      if(idx===undefined || rows[idx]!==list[position])return;
      if(key==='remove'){
        rows.splice(idx,1);
        goals?.splice(idx,1);
      }else{
        const next=indices[position+(key==='up'?-1:1)];
        if(next===undefined)return;
        [rows[idx],rows[next]]=[rows[next],rows[idx]];
        if(goals)[goals[idx],goals[next]]=[goals[next],goals[idx]];
      }
    }))render();
  });
}
function ask(title,detail,yes) {
  const dlg=document.createElement('dialog');dlg.className='restore-dialog';
  dlg.innerHTML=`<h2>${esc(title)}</h2><p>${esc(detail)}</p><div class="row"><button value="cancel">取消</button><button class="primary" value="confirm">${esc(yes)}</button></div>`;
  document.body.append(dlg);
  return new Promise(resolve=>{
    dlg.addEventListener('close',()=>{const result=dlg.returnValue==='confirm';dlg.remove();resolve(result)},{once:true});
    dlg.querySelectorAll('button').forEach(b=>b.onclick=()=>dlg.close(b.value));dlg.showModal();
  });
}
function serverControl(where){
  const wrap=document.createElement('details');wrap.className='card stack';
  wrap.innerHTML='<summary>更改服务器地址</summary><form class="stack"><label class="field">服务器地址<input name="address" type="url" required autocomplete="url"></label><p class="muted small">在新服务器上单独登录。此设备的训练记录保留在原服务器的账号中。</p><div class="row"><button class="secondary" type="submit">保存地址</button><a rel="noreferrer" class="text-button">打开服务器</a></div></form>';
  const form=wrap.querySelector('form'),field=form.elements.address,link=wrap.querySelector('a');
  field.value=preferredServer();link.href=field.value;
  const save=()=>{try{link.href=saveServer(field.value);field.value=link.href;return true}catch(e){field.setCustomValidity(e.message);field.reportValidity();return false}};
  field.oninput=()=>field.setCustomValidity('');
  form.onsubmit=e=>{e.preventDefault();if(save())toast('已保存服务器地址')};
  link.onclick=e=>{if(!form.reportValidity()||!save())e.preventDefault()};
  where.append(wrap);
}
function renderSync() {
  const current=store,info=current.getSyncInfo();
  conflictShown=info.status==='conflict';
  root.innerHTML=`<div class="narrow">${heading('设备与同步')}<section class="card stack"><div class="between"><h2>账号同步</h2><span class="pill" data-sync-status>${esc(statusNames[info.status])}</span></div>
    <div class="list-row"><span>当前账号</span><strong>${esc(store.username)}</strong></div><p class="muted small">当前服务器 · ${esc(location.origin)}</p><p class="muted" data-sync-message>${esc(info.message)}</p>
    ${conflictShown?'<div class="callout stack"><strong>两端的记录有差异</strong><div class="row"><button data-go="backup">备份本机</button><button data-resolve="server">采用服务器版本</button><button data-resolve="local">采用本机版本</button></div></div>':''}
    <button id="do-sync" class="primary">立即同步</button></section></div>`;
  serverControl(root.querySelector('.narrow'));baseEvents();
  root.querySelector('#do-sync').onclick=async()=>{await current.sync();if(store===current)toast(current.getSyncInfo().message)};
  root.querySelectorAll('[data-resolve]').forEach(b=>b.onclick=async()=>{
    if(await ask('确定采用这个版本？','冲突的项目会采用所选版本，其他记录会合并。','采用此版本')&&store===current)await current.resolveConflict(b.dataset.resolve);
  });
}
function renderBackup() {
  const owner=store;
  root.innerHTML=`<div class="narrow">${heading('数据备份')}<div class="card stack"><h2>导出本机记录</h2><p class="muted">备份包含训练记录、每周计划和个人资料，可以保存到「文件」或转移到另一台设备。</p><button class="primary" id="export">导出备份</button></div>
    <div class="card stack"><h2>从备份恢复</h2><label class="field">选择训练手记的 JSON 备份<input id="backup-file" type="file" accept=".json,application/json"></label></div></div>`;
  baseEvents();
  root.querySelector('#export').onclick=()=>{
    const blob=new Blob([JSON.stringify(store.exportBackup(),null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='训练手记-'+trainingDay()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
  };
  root.querySelector('#backup-file').onchange=async e=>{
    const file=e.target.files[0];if(!file)return;
    try{
      const data=JSON.parse(await file.text());
      const legacy=owner.username==='sample01'&&data?.version===1&&data?.format==='fitness-journal';
      if(await ask(legacy?'将旧版个人备份导入 sample01？':'恢复这份备份？','将以备份中的训练记录和周计划替换当前账号记录，并同步到这一账号的其他设备。','恢复备份')){
        if(store!==owner)return;const saved=owner.restoreBackup(data);render();toast(saved?'备份已恢复':owner.getSyncInfo().message);
      }
    }catch(err){toast(err instanceof SyntaxError?'无法读取这份 JSON 备份':err.message||'恢复失败')}
    e.target.value='';
  };
}
function renderInstall() {
  root.innerHTML=`<div class="narrow">${heading('添加到主屏幕')}<div class="card stack"><h2>iPhone</h2><p>在 Safari 打开当前网址，点共享，再选「添加到主屏幕」。如果看到「作为网页 App 打开」，请打开它。</p></div>
    <div class="card stack"><h2>安卓手机</h2>${navigator.userAgent.includes('TrainingJournalAndroid/')?'<p>这台手机已安装安卓版训练手记。</p>':'<p>用手机浏览器下载安装包，打开文件后点「安装」。</p><a class="text-button" href="/fitness/android/training-journal.apk" download>下载安卓版 APK</a>'}${installPrompt?'<button class="secondary" id="install-app">添加网页版到主屏幕</button>':''}</div>
    <div class="card stack"><h2>离线使用</h2><p id="offline-note" class="muted">正在检查此设备的离线状态…</p></div></div>`;
  baseEvents();reportOffline();
  const b=root.querySelector('#install-app');if(b)b.onclick=async()=>{const prompt=installPrompt;installPrompt=null;await prompt.prompt();await prompt.userChoice;render()};
}
let offlineState='checking';
function reportOffline(){const el=root.querySelector('#offline-note');if(el)el.textContent=({ready:'这台设备已缓存本版 App。断网也可以打开并记组。',checking:'请保持联网，等待首次缓存完成。',missing:'此环境尚未启用离线打开。请使用 HTTPS，在手机浏览器中打开。',error:'本次离线缓存未完成，请保持联网后重新打开。'})[offlineState]}
function render() {
  if(!store)return;
  needsRender=false;lastData=store.data;
  const page=currentPage(), tab=page==='import'?'today':['today','history'].includes(page)?page:'me';
  document.title=titles[page]+' · 训练手记';
  document.querySelectorAll('[data-nav]').forEach(a=>a.dataset.nav===tab?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current'));
  const ctx={root,store,go,refresh:render,toast,ask,openImport:()=>go('import'),openTemplates,
    planForDay:(date,data=ctx.store.data)=>planForDate(data,date),onImportSaved:id=>focusImportedSegment(ctx,id),day:activeDay,esc,uid,trainingDay,icon};
  const views={today:renderToday,history:renderHistory,import:renderImport,me:renderMine,profile:renderProfile,plan:renderPlan,templates:renderTemplates,sync:renderSync,backup:renderBackup,install:renderInstall};
  views[page](ctx);
  if(lastPage!==page){window.scrollTo(0,0);lastPage=page}
  updateStatus();
}
function checkDay(){const next=trainingDay();if(next!==activeDay){activeDay=next;render()}}
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;if(currentPage()==='install')render()});
window.addEventListener('appinstalled',()=>{installPrompt=null;toast('已添加到主屏幕')});
function readLocal(key){
  try{return JSON.parse(localStorage.getItem(key))}catch{return null}
}
function writeLocal(key,v){
  try{if(v==null)localStorage.removeItem(key);else localStorage.setItem(key,JSON.stringify(v));return true}catch{return false}
}
function offlineIdentity(){
  const v=readLocal(authKey);
  return v && typeof v.username==='string' && v.nonce && v.until>Date.now() && !readLocal(logoutKey)?v:null;
}
function live(identity){const cached=offlineIdentity();return !!cached&&cached.nonce===identity.nonce&&cached.username===identity.username}
function clearView(){
  store?.dispose();store=null;userSession=null;lastData=null;needsRender=false;
  clearTimeout(toastTimer);toastBox.textContent='';toastBox.classList.remove('show');
  document.querySelectorAll('dialog').forEach(d=>{d.close();d.remove()});
  document.body.classList.add('signed-out');root.replaceChildren();root.hidden=false;
  document.title='登录 · 训练手记';
}
function waiting(text){
  clearView();loginVisible=false;
  const msg=document.createElement('p');msg.setAttribute('role','status');msg.textContent=text;root.append(msg);
}
function login(message=''){
  if(loginVisible && !message)return;
  clearView();loginVisible=true;
  renderLogin(root,{message,onSuccess:()=>{history.replaceState(null,'',location.pathname+'#today');location.reload()}});
  serverControl(root);
}
function activate(identity){
  root.hidden=false;
  if(store && userSession?.nonce===identity.nonce)return;
  clearView();loginVisible=false;userSession=identity;
  document.body.classList.remove('signed-out');
  store=createStore({username:identity.username,isCurrent:()=>live(identity),onUpdate:storeUpdated,onUnauthorized:()=>{
    if(!live(identity))return;
    writeLocal(authKey,null);waiting('正在确认登录状态…');void checkSession();
  }});
  lastPage='';selectedDay=dayIndex(trainingDay());editingOrder=false;render();
}
async function api(path, options={}){
  const ctrl=new AbortController(),t=setTimeout(()=>ctrl.abort(),9000);
  try{return await fetch('./'+path,{credentials:'same-origin',cache:'no-store',redirect:'error',referrerPolicy:'same-origin',signal:ctrl.signal,...options})}
  finally{clearTimeout(t)}
}
function logoutPending(){
  waiting('已在本机锁定账号。联网后可重新登录。');
  const retry=document.createElement('button');retry.textContent='重新连接';retry.onclick=()=>checkSession();root.append(retry);
}
async function checkSession(afterLogin=false){
  if(!accountHost)return;
  const id=++checkId;
  const pending=readLocal(logoutKey);
  if(pending){
    if(!navigator.onLine){logoutPending();return}
    try{
      const r=await api('logout',{method:'POST',headers:{'Content-Type':'application/json','X-Fitness-Account':pending.username},body:'{}'});
      if(id!==checkId)return;
      if(!r.ok && r.status!==401){logoutPending();return}
      if(readLocal(logoutKey)?.nonce===pending.nonce)writeLocal(logoutKey,null);
    }catch{if(id===checkId)logoutPending();return}
  }
  if(!navigator.onLine){
    const known=offlineIdentity();
    if(known)activate(known);else login('首次使用或重新登录需要联网。');
    return;
  }
  try{
    const r=await api('session');
    if(id!==checkId)return;
    if(r.status===401){writeLocal(authKey,null);login();return}
    if(!r.ok)throw new Error();
    const {username}=await r.json();
    if(id!==checkId||readLocal(logoutKey))return;
    if(typeof username!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(username))throw new Error();
    const saved=offlineIdentity();
    const identity=saved?.username===username && !afterLogin?saved:{username,nonce:uid(),until:Date.now()+30*86400000};
    if(!writeLocal(authKey,identity)){login('需要允许此站点使用设备存储，才能安全地记组。');return}
    if(afterLogin)history.replaceState(null,'',location.pathname+'#today');
    activate(identity);
  }catch{
    if(id!==checkId)return;
    const known=offlineIdentity();
    if(known)activate(known);else login('暂时无法确认登录，请检查网络。');
  }
}
async function signOut(){
  const original=store,identity=userSession;
  if(!original||!identity)return;
  if(!await ask('退出当前账号？','本机记录和待同步更改将保留。重新登录同一账号后会继续同步。','退出账号')||store!==original)return;
  ++checkId;
  if(!writeLocal(logoutKey,{username:identity.username,nonce:uid()})){toast('无法锁定此设备的登录状态，请检查浏览器存储');return}
  writeLocal(authKey,null);waiting('正在退出账号…');history.replaceState(null,'',location.pathname);
  navigator.serviceWorker?.controller?.postMessage({type:'account-locked'});
  await checkSession();
}
window.addEventListener('storage',e=>{
  if(!accountHost||![authKey,logoutKey,null].includes(e.key))return;
  if(userSession&&!live(userSession)){waiting('正在切换账号…')}
  void checkSession();
});
window.addEventListener('hashchange',()=>{if(store&&live(userSession))render()});
window.addEventListener('online',()=>checkSession());
window.addEventListener('focus',()=>{checkDay();void checkSession()});
window.addEventListener('pagehide',()=>{if(accountHost)root.hidden=true});
window.addEventListener('pageshow',e=>{if(e.persisted && accountHost){waiting('正在确认账号…');void checkSession()}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden){checkDay();void checkSession();if(needsRender&&store&&live(userSession))render()}});
setInterval(checkDay,15000);
if(accountHost){waiting('正在确认账号…');void checkSession()}
else{
  waiting('请前往训练服务器登录。');
  const link=document.createElement('a');link.href=preferredServer();link.rel='noreferrer';link.textContent='打开训练手记';root.append(link);serverControl(root);
}
if('serviceWorker' in navigator&&window.isSecureContext) {
  navigator.serviceWorker.register('./sw.js?v=sessions1').then(reg=>{
    const watch=worker=>{if(worker)worker.addEventListener('statechange',()=>{if(worker.state==='redundant'&&!reg.active){offlineState='error';reportOffline()}})};
    watch(reg.installing);
    const current=()=>navigator.serviceWorker.controller?.scriptURL.endsWith('/sw.js?v=sessions1');
    if(current())return;
    return new Promise(resolve=>{
      const changed=()=>{if(current()){navigator.serviceWorker.removeEventListener('controllerchange',changed);resolve()}};
      navigator.serviceWorker.addEventListener('controllerchange',changed);changed();
    });
  }).then(()=>{offlineState='ready';reportOffline()}).catch(()=>{offlineState='error';reportOffline()});
}else{offlineState='missing';reportOffline()}
