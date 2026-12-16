const VERSION = 'training-journal-workout-v1.2.1';
const scope=new URL(self.registration.scope);
const protectedHost=scope.pathname==='/fitness/';
const cacheName=protectedHost?'fitness-device-shell-'+VERSION:VERSION;
const files = [
  './index.html','./theme.css?v=workout121','./style.css','./training.css','./importer.css',
  './app.js?v=workout121','./store.js?v=workout121','./training.js?v=workout121','./importer.js?v=workout121',
  './sets.js?v=workout121','./workout.js?v=workout121','./progress.js?v=workout121','./planner.js?v=workout121',
  './templates.js?v=workout121','./login.js?v=workout121','./login.css',
  './manifest.webmanifest','./icon-180.png','./icon-192.png','./icon-512.png'
];
const urls=new Set(files.map(name=>new URL(name,self.registration.scope).href));
// Only versioned application files enter this cache; their bytes are identical for all authorized users.
// The server varies HTTP responses by Cookie/Origin. Match these known assets across renewed sessions.
const assetMatch = (cache, key) => cache.match(key,{ignoreVary:true});
const entry=new URL('./index.html',self.registration.scope).href;
const lockKey=new URL('./__offline_lock',scope).href;
const isPublic=name=>/\/(?:theme\.css|login\.(?:js|css)|manifest\.webmanifest|icon-(?:180|192|512)\.png|qr\.png|sw\.js)$/.test(name);
async function locked(){return !!(await (await caches.open(cacheName)).match(lockKey))}
async function setLock(value){
  const c=await caches.open(cacheName);
  if(value)await c.put(lockKey,new Response('locked'));
  else await c.delete(lockKey);
}
const offlineLogin=()=>new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>训练手记</title><main style="font:18px system-ui;padding:2rem"><h1>训练手记</h1><p>请联网后登录账号。</p><a href="./">重新打开</a></main>',{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}});
self.addEventListener('message',event=>{
  if(protectedHost && event.data?.type==='account-locked')event.waitUntil(setLock(true));
});
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const existed=await caches.has(cacheName);
    const cache=await caches.open(cacheName);
    const requests=files.map(url=>new Request(new URL(url,self.registration.scope),{cache:'reload',credentials:'same-origin'}));
    if(protectedHost){
      const writes=await Promise.allSettled(requests.map(async req=>{
        const response=await fetch(req);
        if(!response.ok || response.redirected || response.headers.get('X-Fitness-Asset')!=='workout-v1.2.1')throw new Error('未取得完整的账号版资源');
        await cache.put(req,response);
      }));
      const failed=writes.find(item=>item.status==='rejected');
      if(failed){if(!existed)await caches.delete(cacheName);throw failed.reason}
    }else{
      await cache.addAll(requests);
    }
    await self.skipWaiting();
  })());
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    const prefix=protectedHost?'fitness-device-shell-training-journal-':'training-journal-';
    await Promise.all((await caches.keys()).filter(key=>key.startsWith(prefix)&&key!==cacheName).map(key=>caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch',event=>{
  const req=event.request;
  if(req.method!=='GET')return;
  if(req.mode==='navigate'){
    const requested=new URL(req.url);
    const home=new URL('./',self.registration.scope);
    if(requested.origin!==home.origin||![home.pathname,new URL(entry).pathname].includes(requested.pathname))return;
    if(protectedHost){
      event.respondWith((async()=>{
        try{
          const live=await fetch(req,{cache:'no-store'});
          if(live.status<500 && live.headers.get('X-Fitness-Asset')!=='workout-v1.2.1'){
            if(live.status===401 || live.headers.get('X-Fitness-Asset')==='account-login-v1')await setLock(true);
            return live;
          }
          if(live.ok)await setLock(false);
          if(await locked())return offlineLogin();
          return (await assetMatch(await caches.open(cacheName),entry)) || live;
        }catch(error){
          if(await locked())return offlineLogin();
          const cached=await assetMatch(await caches.open(cacheName),entry);
          if(cached)return cached;
          throw error;
        }
      })());
    }else{
      event.respondWith(caches.open(cacheName).then(async cache=>(await assetMatch(cache,entry))||fetch(req)));
    }
  }else if(urls.has(req.url)){
    if(protectedHost && !isPublic(new URL(req.url).pathname)){
      event.respondWith((async()=>{
        try{
          const live=await fetch(req,{cache:'no-store'});
          if(live.status<500)return live;
          if(await locked())return live;
          return (await assetMatch(await caches.open(cacheName),req))||live;
        }catch(error){
          if(!await locked()){
            const cached=await assetMatch(await caches.open(cacheName),req);
            if(cached)return cached;
          }
          throw error;
        }
      })());
    }else event.respondWith(caches.open(cacheName).then(async cache=>(await assetMatch(cache,req))||fetch(req)));
  }
});
