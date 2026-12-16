const API = '/api/fitness/state'
const DEFAULT_SERVER = 'https://fitness.example.org'
const copy = (value) => JSON.parse(JSON.stringify(value))
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const blocked = new Set(['__proto__', 'constructor', 'prototype'])
const id = () => globalThis.crypto?.randomUUID?.() || 'profile-' + Date.now().toString(36) + Math.random().toString(36).slice(2)

function blank(profileId = id()) {
  return { profile: { id: profileId, name: '我' }, plan: Array.from({ length: 7 }, () => []),
    exercises: [], segments: [], picks: {}, imports: {}, dayPlans: {}, templates: {}, dayTargets: {}, weekTargets: {},
    workouts: {}, preferences: {}, measurements: {} }
}

// Repeated names can have distinct targets (e.g. a warm-up and a working set).
export function reorderTargets(goals, names, originalNames) {
  const row = goals || []
  if (row.length === names.length && row.every((goal,i) => !goal || goal.exercise === names[i])) return row.slice()
  const slots = new Map()
  row.forEach((goal,i) => {
    const name = originalNames?.[i] ?? goal?.exercise
    if (!name) return
    if (!slots.has(name)) slots.set(name, [])
    slots.get(name).push(goal)
  })
  const offsets = new Map()
  return names.map(name => {
    const index = offsets.get(name) || 0
    offsets.set(name, index + 1)
    return slots.get(name)?.[index] ?? null
  })
}

// Filter after aligning the full row so a warm-up never takes its namesake's working target.
// Keep source indices for edits to existing weekly plans without rewriting old backups.
export function trainingRow(names, goals) {
  const aligned = reorderTargets(goals, names)
  const indices = []
  for (let i = 0; i < names.length; i++) {
    if (aligned[i]?.phase !== 'warmup') indices.push(i)
  }
  return {names:indices.map(i => names[i]), targets:indices.map(i => aligned[i]), indices}
}

function rawRowForDate(data, day) {
  if (Object.hasOwn(data.dayPlans || {}, day)) return [data.dayPlans[day], data.dayTargets?.[day]]
  const weekday = (new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7
  return [data.plan[weekday] || [], data.weekTargets?.[weekday]]
}

export const planForDate = (data, day) => trainingRow(...rawRowForDate(data, day)).names
export const targetsForDate = (data, day) => trainingRow(...rawRowForDate(data, day)).targets

export function isWarmupOnly(data, day, exercise) {
  const [names, goals] = rawRowForDate(data, day)
  return names.includes(exercise) && !trainingRow(names, goals).names.includes(exercise)
}

export function goalsForExercise(data, day, exercise) {
  return targetsForDate(data, day).filter(goal => goal && goal.exercise === exercise)
}

function validDate(day) {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(day) || day.startsWith('0000')) return false
  const stamp = Date.parse(day + 'T12:00:00Z')
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === day
}

const actions = day => Array.isArray(day) && day.every(name => typeof name === 'string' && name.trim())
const validRest = seconds => Number.isInteger(seconds) && seconds >= 0 && seconds <= 3600
const validWeight = kg => Number.isFinite(kg) && kg >= 0
const validPart = set => object(set) && Number.isSafeInteger(set.reps) && set.reps > 0 &&
  (set.kg === null || validWeight(set.kg))
const validTime = time => typeof time === 'string' && Number.isFinite(Date.parse(time))
const validGoal = goal => goal === null || (object(goal) && typeof goal.exercise === 'string' && goal.exercise.trim() &&
  ['warmup', 'formal'].includes(goal.phase) && typeof goal.target === 'string' &&
  (goal.note === undefined || typeof goal.note === 'string') &&
  (goal.kg === undefined || validWeight(goal.kg)) &&
  (goal.restSeconds === undefined || validRest(goal.restSeconds)) &&
  Object.keys(goal).every(key => ['exercise','phase','target','note','kg','restSeconds'].includes(key)))
const validGoalRow = row => Array.isArray(row) && row.every(validGoal)

function validate(data) {
  const fail = () => { throw new Error('训练资料格式无效，保留了原有数据') }
  if (!object(data) || !object(data.profile) || typeof data.profile.id !== 'string' || !data.profile.id ||
      typeof data.profile.name !== 'string' || !Array.isArray(data.plan) || data.plan.length !== 7 ||
      !data.plan.every(weekday => Array.isArray(weekday) && weekday.every(n => typeof n === 'string')) ||
      !Array.isArray(data.exercises) || !data.exercises.every(n => typeof n === 'string') ||
      !Array.isArray(data.segments) || !object(data.picks) || !object(data.imports)) fail()
  // Backups, cached envelopes and server records from earlier releases lack both maps.
  if (data.dayPlans === undefined) data.dayPlans = {}
  if (data.templates === undefined) data.templates = {}
  if (data.dayTargets === undefined) data.dayTargets = {}
  if (data.weekTargets === undefined) data.weekTargets = {}
  if (data.preferences === undefined) data.preferences = {}
  if (data.workouts === undefined) data.workouts = {}
  if (data.measurements === undefined) data.measurements = {}
  if (!object(data.preferences) || !object(data.workouts) || !object(data.measurements)) fail()
  if (data.preferences.restSeconds !== undefined && !validRest(data.preferences.restSeconds)) fail()
  for (const [key,w] of Object.entries(data.workouts)) {
    if (!key || !object(w) || !validDate(w.day) || !validTime(w.startedAt) ||
        (w.endedAt !== null && (!validTime(w.endedAt) || Date.parse(w.endedAt) < Date.parse(w.startedAt)))) fail()
  }
  for (const [day,values] of Object.entries(data.measurements)) {
    if (!validDate(day) || !object(values) || !Object.entries(values).every(([key,num]) =>
      ['weight','fat','chest','arm','waist'].includes(key) && Number.isFinite(num) && num > 0 && (key !== 'fat' || num <= 100))) fail()
  }
  if (!object(data.dayPlans) || !Object.entries(data.dayPlans).every(([day,list]) => validDate(day) && actions(list))) fail()
  for (const [rows,plans,validKey] of [[data.dayTargets,data.dayPlans,validDate],[data.weekTargets,data.plan,key => /^[0-6]$/.test(key)]]) {
    if (!object(rows)) fail()
    for (const [key,goals] of Object.entries(rows)) {
      if (!validKey(key) || !validGoalRow(goals)) fail()
      const row = reorderTargets(goals, plans[key] || [])
      if (row.some(Boolean)) rows[key] = row
      else delete rows[key]
    }
  }
  if (!object(data.templates)) fail()
  for (const [key,t] of Object.entries(data.templates)) {
    if (!/^[a-zA-Z0-9_-]{1,90}$/.test(key) || !object(t) || !['day','week'].includes(t.kind) ||
        typeof t.name !== 'string' || !t.name.trim() || [...t.name].length > 80 || !Array.isArray(t.days) ||
        t.days.length !== (t.kind === 'day' ? 1 : 7) || !t.days.every(actions)) fail()
    if (t.targets !== undefined) {
      if (!Array.isArray(t.targets) || t.targets.length !== t.days.length || !t.targets.every(validGoalRow)) fail()
      t.targets = t.targets.map((goals,i) => reorderTargets(goals,t.days[i]))
      if (!t.targets.some(row => row.some(Boolean))) delete t.targets
    }
  }
  const allIds = new Set()
  for (const segment of data.segments) {
    if (!object(segment) || segment.profileId !== data.profile.id || !['formal','rehab'].includes(segment.kind) ||
        typeof segment.id !== 'string' || !segment.id || allIds.has(segment.id) ||
        typeof segment.exercise !== 'string' || !segment.exercise.trim() || typeof segment.day !== 'string' ||
        !validDate(segment.day) || !Array.isArray(segment.sets)) fail()
    if (segment.workoutId !== undefined && (typeof segment.workoutId !== 'string' || !segment.workoutId)) fail()
    allIds.add(segment.id)
    const setIds = new Set()
    for (const s of segment.sets) {
      if (!validPart(s) || typeof s.id !== 'string' || !s.id || setIds.has(s.id)) fail()
      if (s.second !== undefined && (!validPart(s.second) || (s.second.exercise !== undefined &&
          (typeof s.second.exercise !== 'string' || [...s.second.exercise].length > 128)))) fail()
      setIds.add(s.id)
    }
  }
  function checkKeys(value) {
    if (!value || typeof value !== 'object') return
    for (const k of Object.keys(value)) {
      if (blocked.has(k)) fail()
      checkKeys(value[k])
    }
  }
  checkKeys(data)
  return data
}

function same(a, b) {
  if (a === b) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v,i) => same(v,b[i]))
  if (!object(a) || !object(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b,k) && same(a[k],b[k]))
}

function align(data, profileId) {
  const next = copy(data)
  next.profile.id = profileId
  for (const segment of next.segments) segment.profileId = profileId
  return next
}

// Merge edits to distinct records. Edits to the same set, or competing set sequences,
// require a choice. Choosing a side still preserves unrelated changes from both devices.
function reconcile(base, local, remote, choice) {
  let conflicts = 0
  function clash(left, right) {
    conflicts++
    return choice === 'server' ? right : left
  }
  function merge(path, prev, left, right) {
    if (same(left,right) || same(right,prev)) return left
    if (same(left,prev)) return right
    if (prev === undefined && path.startsWith('data.measurements.') && object(left) && object(right)) prev = {}
    if (path === 'set' || left === undefined || right === undefined) return clash(left,right)
    if (object(prev) && object(left) && object(right)) {
      const out = {}
      for (const k of new Set([...Object.keys(prev), ...Object.keys(left), ...Object.keys(right)])) {
        const value = merge(path + '.' + k, prev[k], left[k], right[k])
        if (value !== undefined) out[k] = value
      }
      return out
    }
    if (Array.isArray(prev) && Array.isArray(left) && Array.isArray(right)) {
      if (path === 'data.plan') return prev.map((day, i) => merge('day', day, left[i], right[i]))
      if (path === 'data.exercises' && prev.every(n => left.includes(n) && right.includes(n))) return [...new Set([...left,...right])]
      if (path === 'data.segments' || path === 'segment.sets') {
        const records = path === 'data.segments', maps = [prev,left,right].map(list => new Map(list.map(v => [v.id,v])))
        const [oldIds,leftIds,rightIds] = maps.map(m => [...m.keys()])
        let order
        if (same(leftIds,rightIds) || same(rightIds,oldIds)) order = leftIds
        else if (same(leftIds,oldIds)) order = rightIds
        else if (records) order = [...new Set([...leftIds,...rightIds])]
        else if(oldIds.every((key,i)=>leftIds[i]===key && rightIds[i]===key))order=[...new Set([...rightIds,...leftIds])]
        else return clash(left,right)
        // Include a deleted record when the other side also edited it so deletion is explicit.
        const seen = new Set([...order,...leftIds,...rightIds]), result = []
        for (const key of seen) {
          const v = merge(records ? 'segment' : 'set', ...maps.map(m => m.get(key)))
          if (v !== undefined) result.push(v)
        }
        return result
      }
    }
    return clash(left,right)
  }
  // A schedule and its targets must come from the same device during a conflict.
  function bundle(data) {
    const {plan,dayPlans,weekTargets,dayTargets,templates,...other} = data
    const routines = Object.fromEntries(Object.entries(templates).map(([id,{kind,days,targets,...meta}]) =>
      [id,{...meta,schedule:[kind,days,targets]}]))
    return {...other,templates:routines,plan:plan.map((names,i) => [names,weekTargets[i]]),
      dayPlans:Object.fromEntries(Object.entries(dayPlans).map(([day,names]) => [day,[names,dayTargets[day]]]))}
  }
  const merged = merge('data',bundle(base),bundle(local),bundle(remote))
  const value = {...merged,plan:[],weekTargets:{},dayPlans:{},dayTargets:{},templates:{}}
  // One phone may have removed the last old segment while another added a new one.
  value.workouts = {...merged.workouts}
  for (const {workoutId:id,day} of value.segments) {
    if (!id || Object.hasOwn(value.workouts,id)) continue
    const source = [remote,local,base].map(d=>d.workouts[id]).find(w=>w?.day === day)
    if (source) value.workouts[id] = source
  }
  merged.plan.forEach(([names,goals],i) => {
    value.plan.push(names)
    if (goals) value.weekTargets[i] = goals
  })
  for (const [day,[names,goals]] of Object.entries(merged.dayPlans)) {
    value.dayPlans[day] = names
    if (goals) value.dayTargets[day] = goals
  }
  for (const [id,{schedule:[kind,days,targets],...meta}] of Object.entries(merged.templates)) {
    value.templates[id] = {...meta,kind,days}
    if (targets) value.templates[id].targets = targets
  }
  return { value, conflicts }
}

export function serverHome(input) {
  let u
  try {u=new URL(String(input||'').trim())}catch{throw new Error('请填写完整的 HTTPS 服务器地址')}
  const loopback=['localhost','127.0.0.1','[::1]'].includes(u.hostname)
  if((u.protocol!=='https:' && !(loopback && u.protocol==='http:')) || u.username || u.password || u.search || u.hash)
    throw new Error('请填写 HTTPS 服务器地址，不包含账号、密码或查询参数')
  if(!['/','/fitness','/fitness/'].includes(u.pathname))throw new Error('请填写服务器根地址或 /fitness/ 入口')
  return u.origin+'/fitness/'
}
const addressKey='fitness-journal.server.v2'
export function preferredServer(){
  try{
    const address=localStorage.getItem(addressKey)
    if(address)return serverHome(address)
    const old=JSON.parse(localStorage.getItem('fitness-journal-v1'))
    if(old?.preferredUrl || old?.config?.url)return serverHome(old.preferredUrl||old.config.url)
  }catch{}
  return serverHome(DEFAULT_SERVER)
}
export function saveServer(address){
  const validated=serverHome(address)
  localStorage.setItem(addressKey,validated)
  return validated
}
export function createStore({username,onUpdate,onUnauthorized,isCurrent}) {
  const key='fitness-journal.account.v2.'+encodeURIComponent(username)
  const lifecycle=new AbortController()
  let disposed=false, blocked=false, envelope, snapshot, timer, op, conflictVersion=null
  let status='pending', message='准备同步'
  const active=()=>!disposed && isCurrent()
  const notify=()=>{if(!disposed)queueMicrotask(()=>{if(active())onUpdate()})}
  const tell=(s,m)=>{if(s!==status || m!==message){status=s;message=m;notify()}}
  function checked(raw){
    const v=JSON.parse(raw)
    if(v.format!==2 || v.owner!==username || !Number.isSafeInteger(v.version)||v.version<0)throw new Error('此账号的缓存格式无效')
    validate(v.data);if(v.base!==null)validate(v.base)
    return v
  }
  try{
    snapshot=localStorage.getItem(key)
    if(snapshot)envelope=checked(snapshot)
    else{
      envelope={format:2,owner:username,data:blank('fitness-'+username),base:null,version:0}
      snapshot=JSON.stringify(envelope);localStorage.setItem(key,snapshot)
    }
  }catch{blocked=true;status='error';message='无法读取此账号的缓存，已暂停保存以保护原有记录'
    envelope={format:2,owner:username,data:blank('fitness-'+username),base:null,version:0}}
  function read(){
    const raw=localStorage.getItem(key)
    if(raw!==snapshot){envelope=checked(raw);snapshot=raw}
  }
  function save(next){
    if(!active()||blocked)return false
    try {const raw=JSON.stringify(next);localStorage.setItem(key,raw);envelope=next;snapshot=raw;return true}
    catch{tell('error','设备空间不足，本次更改未保存');return false}
  }
  async function request(payload){
    if(!active())throw new Error('账号已经切换')
    const controller=new AbortController(), cancel=()=>controller.abort()
    lifecycle.signal.addEventListener('abort',cancel,{once:true})
    const timeout=setTimeout(cancel,12000)
    try{
      const headers={'X-Fitness-Account':username,'X-Fitness-Workouts':'1'}
      if(payload){headers['Content-Type']='application/json';headers['X-Fitness-Targets']='1'}
      const r=await fetch(API,{method:payload?'PUT':'GET',credentials:'same-origin',cache:'no-store',redirect:'error',
        referrerPolicy:'same-origin',headers,body:payload?JSON.stringify(payload):undefined,signal:controller.signal})
      if(!active())throw new Error('账号已经切换')
      if(r.status===401){onUnauthorized();throw new Error('请重新登录')}
      if(r.status===409 && payload)return {retry:true}
      if(!r.ok)throw new Error('服务器暂时无法同步（'+r.status+'）')
      const result=await r.json()
      if(!Number.isSafeInteger(result.version)||result.version<0)throw new Error('服务器返回了无效的版本')
      if(!payload && result.data!==null)validate(result.data)
      return result
    }finally{clearTimeout(timeout);lifecycle.signal.removeEventListener('abort',cancel)}
  }
  function schedule(delay=200){
    clearTimeout(timer);if(active()&&!blocked)timer=setTimeout(()=>store.sync(),delay)
  }
  async function exchange(choice,expected){
    if(!navigator.onLine){tell('pending','本机已保存，联网后继续同步');return false}
    if(status!=='conflict'||choice)tell('syncing','正在同步')
    for(let i=0;i<4;i++){
      const remote=await request()
      if(!active())return false
      read()
      const current=envelope.data, local=remote.data?align(current,remote.data.profile.id):current
      const base=envelope.base?align(envelope.base,local.profile.id):blank(local.profile.id)
      const canChoose=choice && expected===remote.version
      const merged=remote.data?reconcile(base,local,remote.data,canChoose?choice:null):{value:local,conflicts:0}
      if(merged.conflicts&&!canChoose){
        conflictVersion=remote.version
        tell('conflict','两台设备修改了同一内容，请选择保留哪一端。其他更改会一并保留。')
        return false
      }
      validate(merged.value)
      let version=remote.version
      if(!same(merged.value,remote.data) && (remote.data!==null || !same(local,blank(local.profile.id)))){
        const reply=await request({baseVersion:version,data:merged.value})
        if(!active())return false
        if(reply.retry)continue
        version=reply.version
      }
      read()
      const changed=!same(current,envelope.data)
      // A version acknowledgement alone must not reset the form the user is editing.
      // The view distinguishes actual changes by the identity of store.data.
      const candidate=changed?align(envelope.data,merged.value.profile.id):merged.value
      const next={...envelope,version,data:same(candidate,envelope.data)?envelope.data:candidate,
        base:changed?align(current,merged.value.profile.id):merged.value}
      if(!same(envelope,next)&&!save(next))return false
      conflictVersion=null
      if(!changed){tell('synced','已与此账号的服务器记录同步');if(!same(current,next.data))notify();return true}
      notify()
    }
    tell('pending','其他设备正在保存，将自动重试');schedule(800);return false
  }
  function sync(choice){
    if(!active()||blocked)return Promise.resolve(false)
    if(op)return choice?op.then(()=>sync(choice)):op
    op=exchange(choice,conflictVersion).catch(e=>{
      if(active())tell(same(envelope.data,envelope.base)?'error':'pending',e instanceof TypeError||e.name==='AbortError'?'暂时无法连接服务器，记录保存在本机':e.message)
      return false
    }).finally(()=>{op=null})
    return op
  }
  const store={
    username,
    get data(){return envelope.data},
    getSyncInfo(){return {status,message,url:location.origin,pending:!same(envelope.data,envelope.base)}},
    change(fn){
      if(!active()||blocked)return false
      try{
        read();const data=copy(envelope.data);fn(data);validate(data)
        if(same(data,envelope.data))return true
        if(!save({...envelope,data}))return false
        if(status!=='conflict')tell('pending','已保存在此设备，待同步')
        schedule();notify();return true
      }catch(e){tell('error',e.message||'无法保存更改');return false}
    },
    sync:()=>sync(null),
    resolveConflict(choice){return ['local','server'].includes(choice)&&conflictVersion!==null?sync(choice):Promise.resolve(false)},
    exportBackup(){if(!active())throw new Error('请重新登录');read();return {format:'fitness-journal',version:2,username,server:location.origin,exportedAt:new Date().toISOString(),data:copy(envelope.data)}},
    restoreBackup(obj){
      const legacyOwner=username==='sample01'&&obj?.version===1&&!obj.username&&!obj.server
      if(obj?.format!=='fitness-journal'||(!legacyOwner&&(obj.version!==2||obj.username!==username||obj.server!==location.origin)))
        throw new Error('请选择此服务器上当前账号导出的备份')
      const d=validate(obj.data)
      return store.change(data=>Object.assign(data,align(d,data.profile.id)))
    },
    dispose(){disposed=true;lifecycle.abort();clearTimeout(timer);clearInterval(poll)}
  }
  const options={signal:lifecycle.signal}
  window.addEventListener('storage',e=>{if(e.key===key && active()){try{read();notify();schedule()}catch{tell('error','无法读取此账号缓存')}}},options)
  window.addEventListener('online',()=>schedule(0),options)
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule(0)},options)
  const poll=setInterval(()=>{if(!document.hidden&&status!=='conflict'&&navigator.onLine)schedule(0)},5000)
  schedule(0)
  return store
}
