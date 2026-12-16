// node --experimental-vm-modules server/test_sync.mjs [python-executable]
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes, webcrypto } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const python = process.argv[2] || 'python'
const tmp = await mkdtemp(join(tmpdir(), 'training-sync-test-'))
const serverPath = fileURLToPath(new URL('serve.py', import.meta.url))
const source = await readFile(new URL('../dist/store.js', import.meta.url), 'utf8')
const credentials = Array.from({length:10}, (_,i)=>({username:'sample'+String(i+1).padStart(2,'0'),password:randomBytes(24).toString('hex')}))
const origin='https://app.example.test'
let baseUrl
async function login(url,account=credentials[0]) {
  const res=await fetch(url+'/fitness/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(account)})
  assert.equal(res.status,200);return res.headers.get('Set-Cookie').split(';')[0]
}
let service
async function start(db) {
  service = spawn(python, ['-u', serverPath, '--port', '0', '--database', db], {
    env: {...process.env, FITNESS_PUBLIC_ORIGIN:origin, PYTHONIOENCODING:'utf-8'},
    stdio: ['ignore','pipe','pipe'],
  })
  let stderr=''
  service.stderr.on('data',chunk=>{stderr+=chunk})
  return await new Promise((resolve,reject)=>{
    service.once('error',reject)
    service.once('exit',code=>reject(new Error('Server exited '+code+': '+stderr)))
    service.stdout.on('data',chunk=>{
      const m=chunk.toString().match(/'127\.0\.0\.1', (\d+)/)
      if(m)resolve('http://127.0.0.1:'+m[1])
    })
  })
}
async function stop() {
  if(!service || service.exitCode!==null || service.signalCode!==null) return
  const exited=once(service,'exit');service.kill();await exited
}
async function device(memory=new Map()) {
  const env={offline:false,loseAck:false};const cookie=await login(baseUrl)
  const context=vm.createContext({
    localStorage:{getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)},
    window:{addEventListener(){},location:{pathname:'/',origin:'http://localhost'}},document:{addEventListener(){},hidden:false},location:{origin:'http://localhost',pathname:'/'},
    URL,AbortController,crypto:webcrypto,queueMicrotask,navigator:{onLine:true},
    setTimeout(){},clearTimeout(){},setInterval(){},clearInterval(){},
    fetch:async(url,options)=>{
      if(env.offline)throw Error('offline')
      const response=await fetch(new URL(url,baseUrl),{...options,headers:{...options.headers,Origin:origin,Cookie:cookie}})
      if(env.loseAck && options.method==='PUT'){env.loseAck=false;throw Error('response lost')}
      return response
    },
  })
  const module=new vm.SourceTextModule(source,{context})
  await module.link(()=>{});await module.evaluate()
  return {store:module.namespace.createStore({username:'sample01',onUpdate(){},onUnauthorized(){},isCurrent:()=>true}),env}
}
function writeSet(store) {
  assert(store.change(d=>d.segments.push({id:'s',profileId:d.profile.id,day:'2026-11-24',exercise:'下拉',
    kind:'formal',startedAt:'2026-11-24T03:00:00Z',note:'',sets:[{id:'g',kg:40,reps:15,note:''}]})))
}
const db=join(tmp,'training.sqlite'), backup=join(tmp,'backup.sqlite')
try {
  const setup=spawn(python,[serverPath,'--database',db,'--provision-accounts'],{stdio:['pipe','ignore','ignore']})
  const done=once(setup,'exit');setup.stdin.end(JSON.stringify({accounts:credentials}));assert.equal((await done)[0],0)
  let url=baseUrl=await start(db)
  const disk=new Map(), a=await device(disk), b=await device()
  assert.equal(a.store.getSyncInfo().status,'pending')
  const reopened=await device(disk)
  assert.equal(reopened.store.data.profile.id,a.store.data.profile.id)
  const unavailable=await device({get:()=>null,set(){throw Error('Disk full')}})
  assert.equal(unavailable.store.getSyncInfo().status,'error')
  assert.equal(unavailable.store.change(d=>d.profile.name='changed'),false)
  assert.equal((await fetch(url+'/api/fitness/state')).status,401)
  assert.equal((await fetch(url+'/api/fitness/state',{method:'OPTIONS',headers:{Origin:'https://another.example'}})).status,403)
  writeSet(a.store)
  assert(await a.store.sync());assert(await b.store.sync())
  assert.equal(a.store.data.profile.id,b.store.data.profile.id)
  assert.equal(b.store.data.segments[0].sets[0].kg,40)
  a.env.offline=true
  a.store.change(d=>d.segments[0].sets.push({id:'g2',kg:35,reps:15,note:''}))
  assert.equal(await a.store.sync(),false)
  assert.equal(a.store.getSyncInfo().status,'pending')
  a.env.offline=false;a.env.loseAck=true
  assert.equal(await a.store.sync(),false)
  assert(await a.store.sync());assert(await b.store.sync())
  assert.equal(b.store.data.segments[0].sets.length,2)
  a.store.change(d=>d.segments[0].sets[0].kg=45)
  const beforeAck=a.store.data
  b.store.change(d=>{d.segments[0].sets[0].kg=37.5;d.plan[4].push('深蹲')})
  assert(await a.store.sync());assert.equal(await b.store.sync(),false)
  assert.equal(a.store.data,beforeAck,'an acknowledgement with no cloud edits must preserve the active form')
  assert.equal(b.store.getSyncInfo().status,'conflict')
  // Resolving just the collided group keeps the unrelated Friday schedule.
  assert(await b.store.resolveConflict('server'));assert(await a.store.sync())
  assert.equal(a.store.data.segments[0].sets[0].kg,45)
  assert.equal(a.store.data.plan[4][0],'深蹲')
  a.store.change(d=>d.profile.name='训练者')
  b.store.change(d=>d.plan[2].push('划船'))
  assert(await a.store.sync());assert(await b.store.sync())
  assert.equal(b.store.data.profile.name,'训练者')
  await a.store.sync()
  a.store.change(d=>{
    d.workouts.demo={day:'2026-12-08',startedAt:'2026-12-08T10:00:00Z',endedAt:null}
    d.segments.push({...d.segments[0],day:'2026-12-08',id:'demo1',workoutId:'demo'})
  })
  assert(await a.store.sync());assert(await b.store.sync())
  a.store.change(d=>{d.segments.pop();delete d.workouts.demo;d.measurements['2026-12-08']={weight:62}})
  b.store.change(d=>{d.segments.push({...d.segments[1],id:'demo2'});d.measurements['2026-12-08']={waist:73}})
  assert(await a.store.sync());assert(await b.store.sync())
  assert.equal(b.store.data.segments[1].id,'demo2')
  assert.equal(b.store.data.workouts.demo.day,'2026-12-08')
  assert.equal(b.store.data.measurements['2026-12-08'].weight,62)
  assert.equal(b.store.data.measurements['2026-12-08'].waist,73)
  b.store.change(d=>{d.segments.pop();delete d.workouts.demo;delete d.measurements['2026-12-08']})
  assert(await b.store.sync());assert(await a.store.sync())
  const readState=async u=>(await fetch(u+'/api/fitness/state',{headers:{Cookie:await login(u),'X-Fitness-Account':'sample01'}})).json()
  const rowGoal={exercise:'划船',phase:'formal',target:'4 组 × 15 次'}
  const routine={name:'上肢',kind:'day',days:[['卧推','划船']],targets:[[null,rowGoal]]}
  a.store.change(d=>{
    d.templates.upper=routine;d.dayPlans['2026-12-08']=['卧推','划船']
    d.dayTargets['2026-12-08']=[null,rowGoal]
    d.weekTargets[4]=[{exercise:'深蹲',phase:'formal',target:'3 组 × 10 次'}]
  })
  b.store.change(d=>{d.templates.lower={name:'腿部',kind:'day',days:[['深蹲']]};d.dayPlans['2026-12-09']=[]})
  assert(await a.store.sync());assert(await b.store.sync());assert(await a.store.sync())
  // An edit to a target competes with a replacement of that same date's plan.
  a.store.change(d=>{d.dayTargets['2026-12-08'][1].target='3 组 × 12 次'})
  b.store.change(d=>{d.dayPlans['2026-12-08']=['卧推'];delete d.dayTargets['2026-12-08']})
  assert(await a.store.sync());assert.equal(await b.store.sync(),false)
  assert(await b.store.resolveConflict('server'))
  const withPlans=await readState(url)
  assert.deepEqual(Object.keys(withPlans.data.templates).sort(),['lower','upper'])
  assert.deepEqual(withPlans.data.dayPlans,{'2026-12-08':['卧推','划船'],'2026-12-09':[]})
  // A pre-template release sends neither field when editing a legacy profile.
  const oldWrite=structuredClone(withPlans.data)
  delete oldWrite.templates;delete oldWrite.dayPlans;delete oldWrite.dayTargets;delete oldWrite.weekTargets
  oldWrite.profile.name='旧客户端更新'
  const legacyWrite=await fetch(url+'/api/fitness/state',{method:'PUT',headers:{Origin:origin,Cookie:await login(url),'Content-Type':'application/json','X-Fitness-Account':'sample01'},body:JSON.stringify({baseVersion:withPlans.version,data:oldWrite})})
  assert.equal(legacyWrite.status,200)
  const original=await readState(url)
  assert.deepEqual(original.data.templates,withPlans.data.templates)
  assert.deepEqual(original.data.dayPlans,withPlans.data.dayPlans)
  assert.deepEqual(original.data.dayTargets,withPlans.data.dayTargets)
  assert.deepEqual(original.data.weekTargets,withPlans.data.weekTargets)
  assert.equal(original.data.profile.name,'旧客户端更新')
  assert(await b.store.sync())
  const dataCopy=b.store.exportBackup()
  assert(!JSON.stringify(dataCopy).includes(credentials[0].password))
  const c=await device();assert(c.store.restoreBackup(dataCopy))
  assert.equal(c.store.data.segments[0].sets.length,2)
  assert.deepEqual(Array.from(c.store.data.templates.upper.days[0]),['卧推','划船'])
  assert.equal(c.store.data.templates.upper.targets[0][1].target,rowGoal.target)
  assert.equal(c.store.data.dayTargets['2026-12-08'][1].target,'3 组 × 12 次')
  assert.throws(()=>c.store.restoreBackup({...dataCopy,data:{...dataCopy.data,dayPlans:{'2026-02-31':['卧推']}}}))
  assert.throws(()=>c.store.restoreBackup({...dataCopy,data:{}}))
  const backupProc=spawn(python,[serverPath,'--database',db,'--backup',backup],{stdio:'ignore'})
  assert.equal((await once(backupProc,'exit'))[0],0)
  await stop();url=await start(backup)
  assert.deepEqual(await readState(url),original)
  const edited=structuredClone(original.data)
  edited.templates.upper={...routine,days:[['划船','推举']]};delete edited.templates.upper.targets
  edited.dayPlans['2026-12-08']=['推举']
  edited.plan[4]=[]
  const response=await fetch(url+'/api/fitness/state',{method:'PUT',headers:{Origin:origin,Cookie:await login(url),'Content-Type':'application/json','X-Fitness-Account':'sample01'},body:JSON.stringify({baseVersion:original.version,data:edited})})
  assert.equal(response.status,200)
  const legacyEdit=await readState(url)
  assert.deepEqual(legacyEdit.data.dayTargets,{})
  assert.deepEqual(legacyEdit.data.weekTargets,{})
  assert.deepEqual(legacyEdit.data.templates.upper.targets,[[rowGoal,null]])
  const headers={Origin:origin,Cookie:await login(url),'Content-Type':'application/json','X-Fitness-Account':'sample01','X-Fitness-Targets':'1'}
  const latest={...headers,'X-Fitness-Workouts':'1'}
  const put=(state,requestHeaders)=>fetch(url+'/api/fitness/state',{method:'PUT',headers:requestHeaders,body:JSON.stringify({baseVersion:state.version,data:state.data})})
  const updated=structuredClone(legacyEdit)
  const first=updated.data.segments[0]
  first.workoutId='session'
  first.sets[0].second={kg:7.5,reps:20}
  updated.data.workouts={session:{day:first.day,startedAt:first.day+'T06:00:00Z',endedAt:null}}
  updated.data.preferences={restSeconds:75}
  updated.data.measurements={[first.day]:{weight:65,waist:76.5}}
  Object.assign(updated.data.templates.upper.targets[0][0],{kg:17.5,restSeconds:45})
  assert.equal((await put(updated,latest)).status,200)
  const oldView=await readState(url)
  assert.deepEqual(oldView.data.templates.upper.targets,[[rowGoal,null]])
  delete oldView.data.segments[0].workoutId
  delete oldView.data.segments[0].sets[0].second
  delete oldView.data.measurements
  oldView.data.segments[0].sets[0].reps+=1
  assert.equal((await put(oldView,headers)).status,200)
  const current=await (await fetch(url+'/api/fitness/state',{headers:latest})).json()
  first.sets[0].reps+=1
  assert.deepEqual(current.data,updated.data)
  // Bad uploads must not change the saved payload or advance its version.
  for(const invalidate of [
    s=>{s.day='2026-02-30'},
    s=>{s.exercise=' \t　'},
    s=>{delete s.sets[0].kg},
    s=>{delete s.sets[0].second.kg},
    s=>{s.sets[0].reps=Number.MAX_SAFE_INTEGER+1},
  ]){
    const rejected=structuredClone(current)
    invalidate(rejected.data.segments[0])
    assert.equal((await put(rejected,latest)).status,400)
    assert.deepEqual(await (await fetch(url+'/api/fitness/state',{headers:latest})).json(),current)
  }
  current.data.segments[0].sets[0].second.reps=0
  assert.equal((await put(current,latest)).status,400)
  delete current.data.segments[0].sets[0].second
  assert.equal((await put(current,latest)).status,200)
  assert.equal((await readState(url)).data.segments[0].sets[0].second,undefined)
  const unloaded=await (await fetch(url+'/api/fitness/state',{headers:latest})).json()
  unloaded.data.segments[0].sets[0].kg=null
  assert.equal((await put(unloaded,latest)).status,200)
  assert.equal((await readState(url)).data.segments[0].sets[0].kg,null)
  console.log('Passed: auth, CORS, account login, offline edits, lost reply and retry, conflict resolution, concurrent merge, JSON backup, SQLite backup and restart.')
} finally {
  await stop()
  for (const file of [db,backup]) for (const suffix of ['', '-wal', '-shm']) await rm(file+suffix,{force:true})
  await rmdir(tmp)
}
