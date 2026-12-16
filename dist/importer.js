import {formatSet, isAssisted, splitExercises} from './sets.js?v=workout121';

// A batch has one training date. Keep the original paste until the entire batch commits.
const draftKey = account => 'training-journal.import.account.v2.'+encodeURIComponent(account);
const SAMPLE = '宽距高位下拉 4×15 2组40kg 2组35kg（尽量保持行程）\n窄距高位下拉 4×15 2组40kg 2组35kg';
const MAX_SETS = 500;
const PARSER_VERSION = 2;
const notePattern = /[（(](?:[^()（）]|[（(][^()（）]*[）)])*[）)]/gu;
const datePattern = /(?:(\d{4})\s*(?:年|[-/])\s*)?(\d{1,2})\s*(?:月|[-/])\s*(\d{1,2})(?:\s*[日号])?|今天|今日|昨天|昨日|前天|明天|后天/gu;
const weekdayPattern = '(?:周|星期|礼拜)([一二三四五六日天])';
const optionalClock = '(?:[\\sT,]*(\\d+:\\d+(?::\\d+)?))?';
const calendarStamp = new RegExp('('+datePattern.source+')(?:\\s*'+weekdayPattern+')?'+optionalClock+'(?:\\s*'+weekdayPattern+')?', 'gu');
const weekdayStamp = new RegExp('(上|本|这|下)?'+weekdayPattern+optionalClock,'gu');
const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
function localDateParts(y,m,d) {
  const t = new Date(Date.UTC(y,m-1,d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m-1 && t.getUTCDate() === d ? t.toISOString().slice(0,10) : null;
}
function dateShift(day,delta) {
  const t = new Date(day+'T12:00:00Z');
  t.setUTCDate(t.getUTCDate()+delta);
  return t.toISOString().slice(0,10);
}
function withoutDates(line, today, dates, errors) {
  function addDate(label,day,clock,calendarDay) {
    if (!day || (clock && !/^(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(clock))) {
      errors.push('日期或时间无效：'+label.trim());
      return;
    }
    // Relative words such as 昨天 name a training day. Calendar dates and
    // weekdays with a wall time use the UTC+8 01:00 training-day boundary.
    dates.add(calendarDay && clock && /^0{1,2}:/.test(clock) ? dateShift(day,-1) : day);
  }
  line=line.replace(/(\d{4})\.(\d{1,2})\.(\d{1,2})(?!\d)/g,'$1-$2-$3')
    .replace(/^(\s*(?:[*•-]\s*)?)(\d{1,2})\.(\d{1,2})(?=\s|[，,：:])/u,'$1$2月$3日');
  const text=line.replace(calendarStamp,
    (full,token,y,m,d,before,clock,after,offset) => {
      if (offset > 0 && /\d/.test(line[offset-1])) return full;
      // A number followed by a negative weight (8 -5kg) is not a date.
      if (m && !y && /^\s*(?:kgs?|千克|公斤|次|组)/iu.test(line.slice(offset+full.length))) return full;
      let day;
      if (m !== undefined) day=localDateParts(y ? Number(y) : Number(today.slice(0,4)),Number(m),Number(d));
      else day=dateShift(today,({前天:-2,昨天:-1,昨日:-1,明天:1,后天:2})[token]??0);
      const weekday = day && '日一二三四五六'[new Date(day+'T12:00:00Z').getUTCDay()];
      if (day && [before,after].some(v=>v && weekday!==(v==='天'?'日':v))) {
        errors.push('日期与星期不一致：'+full.trim());
      }
      addDate(full,day,clock,m!==undefined);
      return ' ';
    });
  return text.replace(weekdayStamp,(label,week,weekday,clock)=>{
    const idx='一二三四五六日'.indexOf(weekday==='天'?'日':weekday);
    const todayIndex=(new Date(today+'T12:00:00Z').getUTCDay()+6)%7;
    const day=dateShift(today,idx-todayIndex+(({上:-7,下:7})[week||'']??0));
    addDate(label,day,clock,true);
    return ' ';
  });
}
function normalizeText(s) {
  return s.normalize('NFKC').replace(/\\([*×])/g,'$1').replace(/\*{2,}/g,'').replace(/[✕✖×][\uFE0E\uFE0F]?/gu,'×');
}
function row(reps,kg=null,needsWeight=false) {
  return {reps,kg,needsWeight,note:''};
}
const weightUnits='(?:kgs?|公斤|千克)';
function cleanTail(text) {
  return text.replace(/(?:自重|徒手|每组|共计|共|各|组|次|重量|负重|依次|分别|为|重)/gu,'').replace(/[\s,，。、；;:：/×*xX和与加+~｜|]+/gu,'');
}

// A paired prescription represents two parts within one set. Only the literal +
// between repetition counts has this meaning; a list of allocated weights does not.
const partPattern = '(?:(\\d+(?:\\.\\d+)?)\\s*'+weightUnits+'\\s*[×*xX]?\\s*)?(\\d+)\\s*(?:次)?';
const twoParts = new RegExp('^(?:(\\d+)\\s*(?:组\\s*(?:[×*xX]|每组)?|[×*xX])\\s*)?'+partPattern+'\\s*\\+\\s*'+partPattern,'iu');
function parsePaired(entry,match,tail) {
  const [,count,weightA,repsA,weightB,repsB] = match;
  const n = Number(count ?? 1);
  if (!Number.isSafeInteger(n) || n<1 || n>MAX_SETS || !Number(repsA) || !Number(repsB)) {
    entry.errors.push('请核对组数和两段次数，每段至少做 1 次。');
    return;
  }
  const extra = [...tail.matchAll(new RegExp('(\\d+(?:\\.\\d+)?)\\s*'+weightUnits,'giu'))];
  if (extra.length && (extra.length!==2 || weightA || weightB)) {
    entry.errors.push('请按顺序提供两段重量，例如 10kg＋7.5kg，也可先省略重量。');
    return;
  }
  for (const m of extra) tail=tail.replace(m[0],' ');
  if (cleanTail(tail)) {
    entry.errors.push('请核对第二段后的内容：'+tail.trim().slice(0,60));
    return;
  }
  const kgA=weightA ?? extra[0]?.[1], kgB=weightB ?? extra[1]?.[1];
  const [,exercise] = splitExercises(entry.name);
  for (let i=0;i<n;i++) {
    const first=row(Number(repsA),kgA===undefined?null:Number(kgA));
    first.second={kg:kgB===undefined?null:Number(kgB),reps:Number(repsB)};
    if (exercise) first.second.exercise=exercise;
    entry.sets.push(first);
  }
}

function canonicalExercise(name) {
  return name.replace(/\s*\((辅助|助力|自重|徒手|负重|无辅助|无助力)\)/gu,'（$1）')
    .replace(/\s*\+\s*/gu,'＋').trim();
}

function parseEntry(line, notes) {
  const noteIds=[...line.matchAll(/〔注(\d+)〕/g)].map(m=>Number(m[1]));
  const note=noteIds.map(i=>notes[i]).join(' ');
  line=line.replace(/〔注\d+〕/g,' ').replace(/^[\s\-•*·:：#、，,]+|[\s、，,;；]+$/gu,'').trim();
  if(!line) return null;
  const rehab=/^(?:【康复】|\[康复\]|康复[:：]\s*)|(?:【康复】|\[康复\])$/u.test(line);
  line=line.replace(/^(?:【康复】|\[康复\]|康复[:：]\s*)|(?:【康复】|\[康复\])$/gu,'').trim();
  const first=line.search(/\d+(?:\.\d+)?\s*(?:(?:组\s*)?[×*xX]\s*\d|组|次|kgs?\b|公斤|千克)/iu);
  // Keep hyphens within names and list bullets distinct from a signed number.
  const prefix=first===-1?line:line.slice(0,first);
  const name=canonicalExercise(prefix.replace(/\s+[-–—]\s+$/u,'').trimEnd().replace(/[：:，,、×*]+$/gu,''));
  const entry={name,kind:rehab?'rehab':'formal',note,sets:[],errors:[]};
  if(!name)entry.errors.push('缺少动作名称，请在原文中加上名称。');
  if(first===-1) {
    entry.errors.push('未识别到组数和次数。可写成「卧推 3×12 30kg」。');
    return entry;
  }
  if (/(?:-|−\s*)$/u.test(prefix) || /[-−]\s*\d/u.test(line.slice(first))) {
    entry.errors.push('组数、次数和重量不能为负数。若用短横线分隔动作与组数，请在两侧留空格。');
    return entry;
  }
  let rest=line.slice(first);
  const qualification=rest.match(/\((辅助|助力|自重|徒手|负重|无辅助|无助力)\)|(?:无辅助|无助力|辅助|助力|自重|徒手)/u);
  if (qualification) {
    const label=qualification[1] || qualification[0];
    if (!entry.name.includes(label)) entry.name+='（'+label+'）';
    rest=rest.replace(qualification[0],' ');
  }
  const compound=rest.match(twoParts);
  if (compound && !/^\s*(?:kg|公斤|千克)/iu.test(rest.slice(compound[0].length))) {
    parsePaired(entry,compound,rest.slice(compound[0].length));
    return entry;
  }
  const summary=rest.match(/^(\d+)\s*(?:(?:组\s*)?[×*xX]\s*|组\s*[,，]?\s*(?:每组\s*)?)(\d+)(?:\s*次)?/u);
  if(summary){
    const n=Number(summary[1]),reps=Number(summary[2]);
    if(n<1||n>MAX_SETS||reps<1){entry.errors.push('请检查组数和次数（每个动作最多 '+MAX_SETS+' 组）。');return entry}
    rest=rest.slice(summary[0].length);
    const allocations=[...rest.matchAll(new RegExp('(\\d+)\\s*组\\s*(?:[×*xX:]\\s*)?(\\d+(?:\\.\\d+)?)\\s*'+weightUnits,'giu'))];
    if(allocations.length){
      const assigned=allocations.reduce((s,m)=>s+Number(m[1]),0);
      if(assigned>n){entry.errors.push('声明 '+n+' 组，重量分配有 '+assigned+' 组。请改正原文后再识别。');return entry}
      allocations.forEach(m=>{for(let i=0;i<Number(m[1]);i++)entry.sets.push(row(reps,Number(m[2])));rest=rest.replace(m[0],' ')});
      while(entry.sets.length<n)entry.sets.push(row(reps,null,true));
    }else{
      const weights=[...rest.matchAll(new RegExp('(\\d+(?:\\.\\d+)?)\\s*'+weightUnits,'giu'))];
      if(weights.length===1 || weights.length===0){
        for(let i=0;i<n;i++)entry.sets.push(row(reps,weights.length?Number(weights[0][1]):null));
      }else if(weights.length===n){
        weights.forEach(m=>entry.sets.push(row(reps,Number(m[1]))));
      }else{
        entry.errors.push('逐组重量的数量与 '+n+' 组不符。请写明每档重量对应几组。');
      }
      weights.forEach(m=>{rest=rest.replace(m[0],' ')});
    }
  }else{
    // Explicit sets can have different repetitions and weights; keep their order.
    const pair=new RegExp('(\\d+(?:\\.\\d+)?)\\s*'+weightUnits+'\\s*(?:[×*xX/:：]\\s*)?(\\d+)\\s*(?:次)?|(\\d+)\\s*次\\s*(?:[×*xX/:：]\\s*)?(\\d+(?:\\.\\d+)?)\\s*'+weightUnits,'giu');
    const pattern=rest.search(pair)>=0 ? pair : /(\d+)\s*次/gu;
    for(const m of rest.matchAll(pattern)){
      if(entry.sets.length===MAX_SETS){
        entry.sets=[];
        entry.errors.push('每个动作最多 '+MAX_SETS+' 组，请核对后重新识别。');
        return entry;
      }
      entry.sets.push(pattern===pair ? row(Number(m[2]??m[3]),Number(m[1]??m[4])) : row(Number(m[1])));
    }
    rest=rest.replace(pattern,' ');
  }
  if(!entry.sets.length&&!entry.errors.length)entry.errors.push('没有可识别的组，请写明每组次数。');
  const unknown=cleanTail(rest);
  if(unknown)entry.errors.push('还有一段未识别：「'+unknown.slice(0,60)+'」。请修订原文，或将备注放入括号。');
  return entry;
}
export function parseImport(raw,today) {
  const notes=[],dates=new Set(),errors=[];
  const protectedText=raw.replace(notePattern,v=>{
    const inside=normalizeText(v.slice(1,-1)).trim();
    if (/^(辅助|助力|自重|徒手|负重|无辅助|无助力)$/u.test(inside)) return '('+inside+')';
    if (twoParts.test(inside) && !cleanTail(inside.replace(twoParts,''))) return inside;
    notes.push(v);
    return '〔注'+(notes.length-1)+'〕';
  });
  const lines=normalizeText(protectedText).split(/\r?\n/u);
  const entries=[];
  for(const line of lines){
    const stripped=withoutDates(line,today,dates,errors).replace(/^[\s*#\-]*(?:训练(?:日期|日|记录)?|日期)\s*[:：]?\s*$/u,'');
    // A multiplication star is followed by a number. A star before an exercise begins a new entry.
    const pieces=stripped.split(/(?:[；;]|\*\s*(?=[\p{L}【\[]))/u);
    for(const piece of pieces){
      const e=parseEntry(piece,notes);
      if(e)entries.push(e);
    }
  }
  if(dates.size>1)errors.unshift('这段文字包含多个训练日（'+[...dates].sort().join('、')+'）。请按天分开粘贴，整批尚未写入。');
  if(!entries.length)errors.push('没有找到动作。请粘贴至少一个动作及其组数、次数。');
  return {entries,dates:[...dates],errors};
}
function sourceKey(day,source) {
  // Deterministic on both HTTPS and private LAN origins, including browsers without SubtleCrypto.
  const key=JSON.stringify([day,source.trim().replace(/\r\n/g,'\n')]);
  let a=2166136261,b=5381;
  for(let i=0;i<key.length;i++){const v=key.charCodeAt(i);a=Math.imul(a^v,16777619);b=Math.imul(b,33)^v}
  return 'paste-'+(a>>>0).toString(36)+'-'+(b>>>0).toString(36)+'-'+key.length.toString(36);
}
function sameSet(a,b){
  return a.kg===b.kg && a.reps===b.reps && a.second?.kg===b.second?.kg &&
    a.second?.reps===b.second?.reps && a.second?.exercise===b.second?.exercise;
}
function isPrefix(previous,entries){return previous.length<=entries.length&&previous.every((s,i)=>sameSet(s,entries[i]))}
function compact(item){return item.sets.map(set=>formatSet(set,item.name || item.exercise)).join('；')}
function candidates(data,day,item){
  return data.segments.filter(s=>s.profileId===data.profile.id&&s.day===day&&s.exercise===item.name.trim()&&s.kind===item.kind&&s.sets.length);
}
function targetFor(list,selection){return selection?list.find(s=>s.id===selection):list.length===1?list[0]:null}
function partProblem(s){
  return !Number.isSafeInteger(s.reps)||s.reps<=0?'次数须为正整数':s.needsWeight?'请补填重量，或选「无重量」':
    s.kg!==null&&(!Number.isFinite(s.kg)||s.kg<0)?'重量须为非负数':'';
}
function rowProblem(s){
  const problem = partProblem(s);
  if (problem || !s.second) return problem;
  const next = partProblem(s.second);
  return next ? '第二段'+next : '';
}
function lifted(item,existing,idForSet){
  return item.sets.map((s,i)=>({
    id:existing?.sets[i]?.id??idForSet(i),
    kg:s.kg,reps:s.reps,note:s.note||existing?.sets[i]?.note||'',
    ...(s.second ? {second:{...s.second}} : {})
  }));
}
function addedNote(old,note){return !note||old===note?old||'':old?old+'\n'+note:note}
function snapshot(s){return s?JSON.stringify([s.id,s.note,s.sets]):''}
function actionsFor(data,day,item,all){
  const list=candidates(data,day,item),target=targetFor(list,item.targetId);
  const sameBatch=all.filter(x=>x.name.trim()===item.name.trim()&&x.kind===item.kind).length>1;
  const prefix=target&&isPrefix(target.sets,item.sets);
  const identical=prefix&&target.sets.length===item.sets.length&&(!item.note||target.note===item.note);
  const allowed=[...(target&&prefix&&target.sets.length<item.sets.length?['append']:[]),...(target?['replace']:[]),'new','skip'];
  const fallback=(!list.length&&!sameBatch)?'new':identical?'skip':'';
  const action=allowed.includes(item.action)?item.action:fallback;
  return {list,target,action,allowed,identical,sameBatch};
}
const actionLabels={append:'只补后续组',replace:'修正这段原记录',new:'另记一段',skip:'跳过此动作'};
function transaction(data,day,items,source,reviewed) {
  const receipt=sourceKey(day,source);
  if(data.imports?.[receipt])throw Error('这段文字已导入过，本次没有重复写入。');
  const validated=items.map((item,index)=>{
    const {target,action}=actionsFor(data,day,item,items);
    if(!item.name.trim()||!item.sets.length||item.sets.length>MAX_SETS||item.sets.some(rowProblem)||!action||item.errors.length)throw Error('请先完成所有动作的核对。');
    const live=JSON.stringify(candidates(data,day,item).map(snapshot));
    if(live!==reviewed[index])throw Error('原记录刚有更新，请重新核对后再确认。');
    return {item,target,action,index};
  });
  const targets=new Set();
  for(const {target,action} of validated){
    if(action==='replace'||action==='append'){
      if(!target||targets.has(target.id))throw Error('同一原段不能在一批内修正两次，请将其中一个动作另记或跳过。');
      targets.add(target.id);
    }
  }
  let changed=0, lastSegmentId='';
  for(const {item,target,action,index} of validated){
    if(action==='skip')continue;
    const n=item.name.trim();
    const segmentId=receipt+'-a'+index, idForSet=i=>segmentId+'-s'+i;
    if(!data.exercises.includes(n))data.exercises.push(n);
    if(action==='new'){
      // A pasted date alone has no clock time. Use the start of its training day as a stable sort key.
      const startedAt=new Date(Date.parse(day+'T01:00:00+08:00')+index).toISOString();
      data.segments.push({id:segmentId,profileId:data.profile.id,day,exercise:n,kind:item.kind,startedAt,sets:lifted(item,null,idForSet),note:item.note});
    }else if(action==='replace'){target.sets=lifted(item,target,idForSet);target.note=item.note||target.note||''}
    else {
      const rest=lifted(item,target,idForSet).slice(target.sets.length);
      target.sets.push(...rest);
      target.note=addedNote(target.note,item.note);
    }
    lastSegmentId=action==='new'?segmentId:target.id;
    changed++;
  }
  if(changed){data.imports??={};data.imports[receipt]=true}
  return {changed,lastSegmentId};
}

let session=null;
function emptySession(profile,day){return {profile,source:'',day,result:null,opened:[],basedOn:day}}
function getSession(ctx){
  const profile=ctx.store.username;
  if(!session||session.profile!==profile||!ctx.root.querySelector('.import-screen')){
    session=emptySession(profile,ctx.day);
    try{
      const draft=JSON.parse(localStorage.getItem(draftKey(profile)));
      if(draft?.v===1&&draft.profile===profile&&typeof draft.source==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(draft.day)){
        session.draft={source:draft.source,day:draft.day,basedOn:draft.basedOn||ctx.day};
        const old=draft.result;
        if(old && Array.isArray(old.entries) && Array.isArray(old.errors) && Array.isArray(old.dates) &&
            old.entries.every(e=>Array.isArray(e.sets)&&e.sets.length<=MAX_SETS&&Array.isArray(e.errors)&&typeof e.name==='string')){
          session.draft.result=old;
          // Don't let an old preview turn an invalid negative load into a positive one.
          // Keep manual edits to valid previews and interpret relative dates at paste time.
          if(draft.parser!==PARSER_VERSION){
            const fresh=parseImport(draft.source,session.draft.basedOn);
            if(fresh.errors.length || fresh.entries.some(e=>e.errors.length) ||
                old.errors.length || old.entries.some(e=>e.errors.length || /\d+:\d+/.test(e.name)) ||
                fresh.dates.join()!==old.dates.join()){
              session.draft.result=fresh;
              if(fresh.dates.length===1 && draft.day===old.dates[0])session.draft.day=fresh.dates[0];
            }
          }
        }
      }
    }catch{}
  }
  if(!session.source&&!session.result)session.day=ctx.day;
  return session;
}
function persist(s){
  try{
    if(!s.source){localStorage.removeItem(draftKey(s.profile));return}
    localStorage.setItem(draftKey(s.profile),JSON.stringify({v:1,parser:PARSER_VERSION,profile:s.profile,day:s.day,basedOn:s.basedOn,source:s.source,result:s.result}));
  }catch{}
}
function dropdownOptions(values,selected,labels){
  return values.map(v=>'<option value="'+escape(v)+'"'+(v===selected?' selected':'')+'>'+escape(labels[v])+'</option>').join('');
}
function decisionMarkup(data,s,item,index){
  const {list,target,allowed,action,identical,sameBatch}=actionsFor(data,s.day,item,s.result.entries);
  if(!list.length&&!sameBatch)return '';
  let html='<div class="callout stack"><strong>'+(list.length?'同日已有这个动作':'本批还有同名动作')+'</strong>';
  if(list.length>1){
    html+='<label class="field">和哪一段核对<select data-field="targetId" data-i="'+index+'"><option value="">选择原段</option>'+
      list.map((v,i)=>'<option value="'+escape(v.id)+'"'+(target?.id===v.id?' selected':'')+'>第 '+(i+1)+' 段 · '+v.sets.length+' 组'+(v.note?' · '+escape(v.note.slice(0,30)):'')+'</option>').join('')+'</select></label>';
  }
  if(target){
    const info=identical?'各组已经一致，可直接跳过。':allowed.includes('append')?'前 '+target.sets.length+' 组一致，可只补 '+(item.sets.length-target.sets.length)+' 组。':'两段内容有差异，请核对后选择。';
    html+='<p>'+info+'</p><div class="grid2"><div><small class="muted">原有 '+target.sets.length+' 组</small><p>'+escape(compact(target))+'</p>'+(target.note?'<p>'+escape(target.note)+'</p>':'')+'</div><div><small class="muted">导入 '+item.sets.length+' 组</small><p>'+escape(compact(item))+'</p>'+(item.note?'<p>'+escape(item.note)+'</p>':'')+'</div></div>';
  }else if(sameBatch){html+='<p>可分别保留为不同训练段，或跳过重复的一段。</p>'}
  html+='<label class="field">这段怎么记<select data-field="action" data-i="'+index+'"><option value="">请选择</option>'+dropdownOptions(allowed,action,actionLabels)+'</select></label>';
  if(action==='replace')html+='<p class="muted">确认后以上方预览修正选中的原段，其他训练段保留。</p>';
  return html+'</div>';
}
function partInputs(part,exercise,prefix,second=false){
  const label=isAssisted(exercise)?'辅助重量':'重量';
  const inputs='<label class="field">次数<input type="number" inputmode="numeric" step="1" min="1" data-field="'+(second?'secondReps':'reps')+'"'+prefix+' value="'+escape(part.reps??'')+'"></label>'+
    '<label class="field"><span data-weight-label>'+label+' kg</span><input type="number" inputmode="decimal" min="0" step="any" data-field="'+(second?'secondKg':'kg')+'"'+prefix+' value="'+escape(part.kg??'')+'" placeholder="选填"></label>';
  if (!second) return inputs;
  return '<div class="grid2 imp-second"><p class="muted">第二段'+(part.exercise?' · '+escape(part.exercise):'')+'</p>'+inputs+'</div>';
}
function renameItem(node,item,raw){
  item.name=canonicalExercise(raw);
  item.targetId='';
  const [first,second]=splitExercises(item.name);
  const rows=node.querySelectorAll('.imp-set');
  item.sets.forEach((set,i)=>{
    const labels=rows[i].querySelectorAll('[data-weight-label]');
    labels[0].textContent=isAssisted(first)?'辅助重量 kg':'重量 kg';
    if(!set.second)return;
    if(second)set.second.exercise=second;
    else delete set.second.exercise;
    labels[1].textContent=isAssisted(second||first)?'辅助重量 kg':'重量 kg';
    rows[i].querySelector('.imp-second p').textContent='第二段'+(second?' · '+second:'');
  });
}
function editRows(item,i){
  const [first]=splitExercises(item.name);
  return item.sets.map((set,j)=>{
    const prefix=' data-i="'+i+'" data-j="'+j+'"';
    return '<div class="imp-set"><strong>第 '+(j+1)+' 组</strong>'+partInputs(set,first,prefix)+
      '<button type="button" class="ghost" aria-label="移除第 '+(j+1)+' 组" data-act="remove-set"'+prefix+'>移除</button>'+
      (set.second?partInputs(set.second,set.second.exercise||first,prefix,true):'')+
      (set.needsWeight?'<label class="imp-check"><input type="checkbox" data-field="noWeight"'+prefix+'>这组无重量</label>':'')+'</div>';
  }).join('');
}
function itemMarkup(data,s,item,i){
  const split=actionsFor(data,s.day,item,s.result.entries);
  const summary=compact(item);
  const short=summary.length>160?summary.slice(0,158)+'…':summary;
  const force=s.opened.includes(i)||item.sets.some(rowProblem);
  const kindLabels={formal:'正式训练',rehab:'康复训练'};
  return '<article class="card stack imp-item" data-item="'+i+'"><div class="row between"><h3 data-name>'+escape(item.name||'未命名动作')+'</h3><span class="pill" data-count>'+item.sets.length+' 组</span></div>'+
    '<p class="muted" data-summary>'+escape(short)+'</p>'+
    (item.errors.length?'<p class="imp-warning" role="alert">'+item.errors.map(escape).join('<br>')+'</p>':'')+
    '<div data-row-error aria-live="polite"></div><details data-details="'+i+'"'+(force?' open':'')+'><summary>编辑动作与各组</summary><div class="stack imp-details">'+
    '<div class="grid2"><label class="field">动作名称<input data-field="name" data-i="'+i+'" maxlength="128" value="'+escape(item.name)+'"></label>'+
    '<label class="field">训练类型<select data-field="kind" data-i="'+i+'">'+dropdownOptions(['formal','rehab'],item.kind,kindLabels)+'</select></label></div>'+
    editRows(item,i)+'<button type="button" class="secondary" data-act="add-set" data-i="'+i+'">添加一组</button>'+
    '<label class="field">动作备注<textarea rows="2" data-field="note" data-i="'+i+'">'+escape(item.note)+'</textarea></label></div></details>'+
    '<div data-decisions="'+i+'">'+(split.list.length||split.sameBatch?decisionMarkup(data,s,item,i):'')+'</div></article>';
}
export function renderImport(ctx){
  const s=getSession(ctx);
  ctx.root.innerHTML='<section class="stack import-screen" aria-label="粘贴导入"></section>';
  const host=ctx.root.firstElementChild;
  let reviewed=[],busy=false;
  function footer(){
    const output=host.querySelector('[data-footer]');
    if(!output||!s.result)return;
    const data=ctx.store.data, items=s.result.entries;
    const unresolved=items.filter(e=>e.errors.length||!e.name.trim()||!e.sets.length||e.sets.some(rowProblem)||!actionsFor(data,s.day,e,items).action);
    const bad=s.result.errors.length>0||unresolved.length>0||!s.day;
    const duplicate=!!data.imports?.[sourceKey(s.day,s.source)];
    const allSkip=items.length&&items.every(e=>actionsFor(data,s.day,e,items).action==='skip');
    const hint=duplicate?'这批原文已确认导入。同一训练日再次粘贴不会生成重复记录。':bad?(s.result.errors.length?'请修订原文后重新识别。':'还有 '+unresolved.length+' 个动作待核对。'):'确认后整批记入 '+s.day+'。';
    output.innerHTML='<p class="muted" aria-live="polite">'+escape(hint)+'</p><button type="button" class="primary" data-act="commit"'+(bad||duplicate||busy?' disabled':'')+'>'+(duplicate?'已经导入':allSkip?'完成核对，全部跳过':'确认导入')+'</button>';
  }
  function reconcile(){
    const data=ctx.store.data;
    reviewed=s.result.entries.map((item,i)=>{
      const node=host.querySelector('[data-item="'+i+'"]');
      if(node){
        const summary=compact(item);
        node.querySelector('[data-name]').textContent=item.name||'未命名动作';
        node.querySelector('[data-count]').textContent=item.sets.length+' 组';
        node.querySelector('[data-summary]').textContent=summary.length>160?summary.slice(0,158)+'…':summary;
        const p=item.sets.map((x,j)=>{const problem=rowProblem(x);return problem?'第 '+(j+1)+' 组：'+problem:''}).filter(Boolean);
        node.querySelector('[data-row-error]').innerHTML=p.length?'<p class="imp-warning">'+p.map(escape).join('；')+'</p>':'';
        node.querySelector('[data-decisions]').innerHTML=decisionMarkup(data,s,item,i);
      }
      return JSON.stringify(candidates(data,s.day,item).map(snapshot));
    });
    footer();
  }
  function paint(){
    const data=ctx.store.data;
    let html='<header class="page-heading"><div><p class="eyebrow">今日训练</p><h1>粘贴导入</h1></div><button type="button" class="ghost" data-act="back">返回今日</button></header>'+
      '<section class="card stack"><div class="row between"><label class="field" for="import-source"><strong>训练原文</strong></label>'+
      '<button type="button" class="text-button" data-act="sample"'+(s.source?' hidden':'')+'>填入示例</button></div>'+
      '<textarea id="import-source" class="imp-source" rows="5" data-field="source" autocomplete="off">'+escape(s.source)+'</textarea>'+
      (s.draft?'<button type="button" class="secondary" data-act="restore">恢复上次草稿 · '+escape(s.draft.day)+'</button>':'')+
      '<p class="muted">每批只记一个训练日，可包含多个动作。备注写在括号内。</p>'+
      '<button type="button" class="primary" data-act="parse"'+(!s.source.trim()?' disabled':'')+'>'+(s.result?'重新识别原文':'识别文字')+'</button></section>'+
      '<section class="card stack"><div class="grid2"><label class="field">训练日<input required type="date" data-field="day" value="'+escape(s.day)+'"></label>'+
      '<div><span class="muted">归属资料</span><p>'+escape(data.profile.name||'我的训练')+'</p></div></div><p class="muted">训练日于 UTC+8 凌晨 1:00 切换。</p></section>';
    if(s.result){
      html+='<section class="stack" data-results><div class="row between"><h2>识别预览</h2><span class="muted">'+s.result.entries.length+' 个动作</span></div>';
      if(s.result.errors.length)html+='<div class="imp-warning" role="alert">'+s.result.errors.map(escape).join('<br>')+'</div>';
      else if(s.result.dates.length===1)html+='<p class="muted">原文日期识别为 '+escape(s.result.dates[0])+(s.day!==s.result.dates[0]?'，已手动改为 '+escape(s.day):'')+'。</p>';
      html+=s.result.entries.map((e,i)=>itemMarkup(data,s,e,i)).join('')+'<section class="stack" data-footer></section></section>';
    }
    host.innerHTML=html;
    if(s.result)reconcile();
  }
  function parse(){
    if(!s.source.trim())return;
    s.basedOn=ctx.day;
    const result=parseImport(s.source,s.basedOn);
    if(result.dates.length===1)s.day=result.dates[0];
    if(!s.day)s.day=ctx.day;
    s.result=result;s.opened=[];
    persist(s);paint();
    host.querySelector('[data-results]')?.scrollIntoView({block:'start'});
  }
  host.addEventListener('input',ev=>{
    const field=ev.target.dataset.field;
    if(field==='source'){
      s.source=ev.target.value;s.result=null;s.opened=[];
      delete s.draft;
      host.querySelector('[data-act="restore"]')?.remove();
      host.querySelector('[data-act="sample"]').hidden=!!s.source;
      host.querySelector('[data-act="parse"]').disabled=!s.source.trim();
      host.querySelector('[data-act="parse"]').textContent='识别文字';
      host.querySelector('[data-results]')?.remove();persist(s);
      return;
    }
    if(!s.result||!['reps','kg','secondReps','secondKg','name','note'].includes(field))return;
    const item=s.result.entries[Number(ev.target.dataset.i)];
    if(['reps','kg','secondReps','secondKg'].includes(field)){
      const row=item.sets[Number(ev.target.dataset.j)],raw=ev.target.value;
      const set=field.startsWith('second')?row.second:row;
      if(field==='kg'||field==='secondKg'){
        set.kg=raw===''?null:Number(raw);
        if(!field.startsWith('second') && set.kg!==null)set.needsWeight=false;
        if(ev.target.validity.badInput)set.kg=NaN;
      }else set.reps=raw===''?null:Number(raw);
    }else if(field==='name')renameItem(ev.target.closest('[data-item]'),item,ev.target.value);
    else item[field]=ev.target.value;
    item.action='';
    reconcile();persist(s);
  });
  host.addEventListener('change',ev=>{
    const field=ev.target.dataset.field;
    if(field==='day'){
      s.day=ev.target.value;s.result?.entries.forEach(e=>{e.action='';e.targetId=''});
      persist(s);paint();return;
    }
    if(!s.result||!['kind','targetId','action','noWeight'].includes(field))return;
    const i=Number(ev.target.dataset.i),item=s.result.entries[i];
    if(field==='noWeight'){
      const set=item.sets[Number(ev.target.dataset.j)];set.kg=null;set.needsWeight=false;
      if(!s.opened.includes(i))s.opened.push(i);
      item.action='';paint();
    }else{
      item[field]=ev.target.value;
      if(field!=='action')item.action='';
      if(field==='kind')item.targetId='';
      reconcile();
    }
    persist(s);
  });
  host.addEventListener('toggle',ev=>{
    if(!ev.target.matches('details[data-details]'))return;
    const i=Number(ev.target.dataset.details);
    s.opened=s.opened.filter(n=>n!==i);
    if(ev.target.open)s.opened.push(i);
  },true);
  host.addEventListener('click',ev=>{
    const b=ev.target.closest('button[data-act]');
    if(!b||b.disabled)return;
    const act=b.dataset.act;
    if(act==='back'){ctx.go('today');return}
    if(act==='restore'&&s.draft){Object.assign(s,s.draft);delete s.draft;paint();return}
    if(act==='sample'){if(!s.source){s.source=SAMPLE;delete s.draft;persist(s);paint()}return}
    if(act==='parse'){parse();return}
    if(!s.result)return;
    if(act==='add-set'||act==='remove-set'){
      const i=Number(b.dataset.i),item=s.result.entries[i];
      if(act==='add-set'){
        if(item.sets.length>=MAX_SETS){ctx.toast('这个动作已达 '+MAX_SETS+' 组');return}
        const last=item.sets.at(-1);
        const next=row(last?.reps??null,last?.kg??null);
        if(last?.second)next.second={...last.second};
        item.sets.push(next);
      }else item.sets.splice(Number(b.dataset.j),1);
      item.action='';
      if(!s.opened.includes(i))s.opened.push(i);
      persist(s);paint();return;
    }
    if(act==='commit'&&!busy){
      busy=true;b.disabled=true;
      let result,failure='';
      try{
        const saved=ctx.store.change(d=>{
          try{result=transaction(d,s.day,s.result.entries,s.source,reviewed)}catch(e){failure=e.message;throw e}
        });
        if(!saved)throw Error(failure||'保存失败，导入草稿仍保留。');
      }catch(error){
        s.result.entries.forEach(e=>{e.action='';e.targetId=''});
        persist(s);busy=false;paint();ctx.toast(failure||error.message);return;
      }
      s.source='';s.result=null;s.opened=[];persist(s);session=null;
      if(result.changed)ctx.onImportSaved(result.lastSegmentId);
      ctx.go('today');ctx.toast(result.changed?'已导入 '+result.changed+' 个动作':'已完成核对，全部跳过');
    }
  });
  paint();
}
