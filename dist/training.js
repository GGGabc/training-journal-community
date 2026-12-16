import { goalsForExercise, isWarmupOnly, planForDate, targetsForDate } from './store.js?v=sessions1';

// The active input is device-local. Saved training always goes through the shared store.
const blankInput = () => ({ kg: '', reps: '', note: '' });
const draftKey = account => 'training-journal.entry.account.v2.' + encodeURIComponent(account);
let entry, profileKey, lastCommit = -Infinity, undo = null;
let pausedInputs = [];
let dialog = null;
let history = { mode: 'date', date: '', exercise: '', day: '', limit: 12, comparison: false };
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !isNaN(new Date(s + 'T12:00:00Z')) && new Date(s + 'T12:00:00Z').toISOString().slice(0,10) === s;
const shortDay = d => d ? d.slice(5).replace('-', '/') : '';
const btn = (action, text, cls = 'secondary', attrs = '') => `<button type="button" class="${cls}" data-tr="${action}" ${attrs}>${esc(text)}</button>`;
const attr = (key, val) => `data-${key}="${esc(val)}"`;
const own = (data) => data.segments.filter(s => s.profileId === data.profile.id);
const byRecent = (a,b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')) || b.id.localeCompare(a.id);
const exercisesFor = data => [...new Set([...data.plan.flat(), ...data.exercises, ...own(data).map(s => s.exercise)].filter(Boolean))];
const segmentsFor = (data, day, exercise) => own(data).filter(s => s.day === day && s.exercise === exercise && s.sets.length).sort(byRecent);
const trainingDate = d => new Intl.DateTimeFormat('zh-CN',{month:'long', day:'numeric', weekday:'short', timeZone:'UTC'}).format(new Date(d+'T12:00:00Z'));
const pair = row => (row.kg == null ? '未填重量' : row.kg + ' kg') + ' × ' + row.reps + ' 次';
const setValues = set => set ? {kg:set.kg ?? '', reps:set.reps, note:''} : blankInput();
const labelKind = kind => kind === 'rehab' ? '康复' : '正式';
const score = s => s.sets.every(r => r.kg != null) ? s.sets.reduce((n,r) => n + r.kg * r.reps, 0) : null;
const pickKey = (day, name) => day + '|' + name;

export function representative(data, day, exercise) {
  const formal = segmentsFor(data, day, exercise).filter(s => s.kind === 'formal');
  return chooseFrom(formal,data.picks?.[pickKey(day,exercise)]);
}
function chooseFrom(formal, saved) {
  if (!formal.length) return { chosen:null, candidates:[] };
  const most = Math.max(...formal.map(s => s.sets.length));
  let candidates = formal.filter(s => s.sets.length === most);
  const volumes = candidates.map(score);
  if (candidates.length > 1 && volumes.every(v => v !== null)) {
    const largest = Math.max(...volumes);
    candidates = candidates.filter(s => Math.abs(largest - score(s)) < 1e-8);
  }
  return {chosen:candidates.length === 1 ? candidates[0] : candidates.find(s => s.id === saved) || null, candidates};
}

function bestSet(s) {
  let best;
  for (const row of s.sets) {
    if (row.kg == null) continue;
    if (!best || row.kg > best.kg || (row.kg === best.kg && row.reps > best.reps)) best=row;
  }
  return best;
}

export function personalBest(data, day, exercise) {
  const assisted = /辅助|助力|\bassisted\b/i.test(exercise.replace(/(?:无|非|不)(?:辅助|助力)/g, ''));
  let best = null;
  for (const segment of own(data)) {
    if (segment.exercise !== exercise || segment.kind !== 'formal' || segment.day > day) continue;
    for (const set of segment.sets) {
      const load = assisted ? 0 : set.kg ?? 0;
      const rank = best
        ? load - best.load || set.reps - best.set.reps || segment.day.localeCompare(best.day)
        : 1;
      if (rank > 0) best = { day: segment.day, sets: segment.sets, set, load, assisted };
    }
  }
  return best;
}

export function selectComparison(data, day, exercise) {
  const groups = new Map();
  for (const s of own(data)) {
    if(s.exercise!==exercise || s.kind!=='formal' || s.day>day || !s.sets.length) continue;
    if(!groups.has(s.day)) groups.set(s.day,[]);
    groups.get(s.day).push(s);
  }
  const dates = [...groups.keys()].sort().reverse();
  const pending = [], prior = [];
  let today=null;
  for (const d of dates) {
    const {chosen, candidates} = chooseFrom(groups.get(d),data.picks?.[pickKey(d,exercise)]);
    if (!chosen && candidates.length) pending.push({day:d,candidates});
    if (d===day) today=chosen;
    if (chosen && d < day) prior.push(chosen);
  }
  const weighted = prior.map(s => ({s, peak:bestSet(s)})).filter(x => x.peak);
  weighted.sort((a,b) => b.peak.kg-a.peak.kg || b.peak.reps-a.peak.reps || b.s.day.localeCompare(a.s.day));
  const latestDay=dates.find(d=>d<day);
  return {today, previous:prior[0]?.day===latestDay ? prior[0]||null : null, best:weighted[0]?.s||null, pending};
}

function stash() {
  const saved=pausedInputs.length?{...entry,pausedInputs}:entry;
  try { localStorage.setItem(draftKey(profileKey), JSON.stringify(saved)); } catch { /* Training can still be saved in the store. */ }
}
const validEntry = saved => saved && isDay(saved.day) && isDay(saved.clockDay) && typeof saved.exercise === 'string' && ['formal','rehab'].includes(saved.kind) && saved.values;
function dayRecords(data, day) {
  return own(data).filter(s => s.day === day && s.sets.length).sort(byRecent);
}
function defaultEntry(ctx, day = ctx.day) {
  const recent = dayRecords(ctx.store.data,day)[0];
  const exercise = recent?.exercise || ctx.planForDay(day)[0] || '';
  return { clockDay:ctx.day, day, exercise, segment:recent?.id || '', kind:recent?.kind || 'formal', manual:false, dirty:false, values:setValues(recent?.sets.at(-1)), crossed:false };
}
function init(ctx) {
  const key = ctx.store.username;
  if (!entry || profileKey !== key) {
    profileKey=key; entry=defaultEntry(ctx); pausedInputs=[]; undo=null; dialog=null;
    history = {mode:'date',date:'',exercise:'',day:'',limit:12,comparison:false};
    try {
      const saved=JSON.parse(localStorage.getItem(draftKey(key)));
      if (validEntry(saved)) {
        pausedInputs=Array.isArray(saved.pausedInputs)?saved.pausedInputs.filter(d=>validEntry(d)&&d.dirty):[];
        delete saved.pausedInputs;
        entry=saved;
        // Earlier versions also persisted untouched catalog defaults. Only a segment
        // or actual input establishes an intentional choice in those old drafts.
        if (typeof entry.manual !== 'boolean') entry.manual=!!(entry.dirty || entry.segment || entry.kind==='rehab');
      }
    } catch { /* A fresh draft is safe after an invalid saved input. */ }
  }
  if (entry.clockDay !== ctx.day) {
    if (entry.dirty) { entry.crossed=true; entry.clockDay=ctx.day; }
    else { entry=defaultEntry(ctx); dialog=null; undo=null; }
    stash();
  }
  if (!entry.dirty && !entry.segment && entry.exercise && (
    isWarmupOnly(ctx.store.data,entry.day,entry.exercise) ||
    (entry.planned && !ctx.planForDay(entry.day).includes(entry.exercise))
  )) entry.manual=false;
  if (!entry.dirty && !entry.manual) {
    entry=defaultEntry(ctx,entry.day);
  } else if (!entry.dirty && entry.segment) {
    const seg=active(ctx.store.data);
    if(seg){entry.values=setValues(seg.sets.at(-1));entry.kind=seg.kind}
    else {entry=defaultEntry(ctx,entry.day);undo=null;stash()}
  } else if (!entry.exercise && ctx.planForDay(entry.day).length) {
    entry=defaultEntry(ctx,entry.day);
  }
}
function active(data) { return segmentsFor(data,entry.day,entry.exercise).find(s=>s.id === entry.segment); }
function pointAt(ctx, day, name, seg, kind='formal') {
  entry={clockDay:ctx.day, day, exercise:name, segment:seg?.id||'', kind:seg?.kind||kind, manual:true, planned:ctx.planForDay(day).includes(name), dirty:false, values:setValues(seg?.sets.at(-1)), crossed:false};
  undo=null; dialog=null; stash();
}
function parkInput() {
  if(!entry.dirty)return;
  pausedInputs=pausedInputs.filter(d=>!(d.day===entry.day && d.exercise===entry.exercise && d.kind===entry.kind && d.segment===entry.segment));
  pausedInputs.push({...entry,values:{...entry.values}});
}
export function focusImportedSegment(ctx, segmentId) {
  const day=ctx.trainingDay?.() || ctx.day;
  const segment=own(ctx.store.data).find(s=>s.id===segmentId && s.day===day && s.sets.length);
  if(!segment)return;
  const current={...ctx,day};
  init(current);
  parkInput();
  pointAt(current,day,segment.exercise,segment);
}
function previousRef(data) {
  const prior = selectComparison(data,entry.day,entry.exercise).previous;
  if (!prior) return '';
  const last = prior.sets.at(-1);
  return `<p class="tr-hint">上次参考 · ${shortDay(prior.day)} 最后一组 ${esc(pair(last))}</p>`;
}
function personalBestMarkup(data) {
  const best = personalBest(data, entry.day, entry.exercise);
  const label = '<span>历史最高记录</span>';
  if (!best) return `<p class="tr-personal-best">${label}<span>暂无正式组记录</span></p>`;
  const rows = best.sets.map((set, index) => {
    const value = esc(pair(set));
    const result = set === best.set ? `<strong>${value}</strong>` : `<span>${value}</span>`;
    return `<li><span>第 ${index + 1} 组</span>${result}</li>`;
  });
  const byReps = best.load > 0 ? '' :
    `<span>${best.assisted ? '辅助动作 · ' : ''}单组最多 ${esc(best.set.reps)} 次</span>`;
  return `<div class="tr-personal-best">${label}<time datetime="${esc(best.day)}">${esc(best.day)}</time>
    <span class="tr-best-count">共 ${best.sets.length} 组</span>${byReps}
    <ol class="tr-best-sets" aria-label="历史最高记录当轮各组">${rows.join('')}</ol></div>`;
}
function exerciseGoalsMarkup(data) {
  const goals = goalsForExercise(data, entry.day, entry.exercise);
  if (!goals.length) return '';
  const rows = goals.map(goal => `<li><span>${goal.phase === 'warmup' ? '热身目标' : '正式目标'}</span><div><strong>${esc(goal.target || '组次待定')}</strong>${goal.note ? `<small>${esc(goal.note)}</small>` : ''}</div></li>`);
  return `<ul class="tr-exercise-goals" aria-label="当日计划目标">${rows.join('')}</ul>`;
}
function inputs(v,prefix) {
  return `<div class="tr-input-pair"><label class="field"><span>重量 <small>kg · 选填</small></span><input name="${prefix}kg" type="number" min="0" step="any" inputmode="decimal" placeholder="—" value="${esc(v.kg ?? '')}"></label><label class="field"><span>实际次数 <small>次</small></span><input name="${prefix}reps" type="number" min="1" step="1" required inputmode="numeric" placeholder="—" value="${esc(v.reps)}"></label></div>`;
}
function readSet(form) {
  const kgEl=form.querySelector('[name=kg]'), repsEl=form.querySelector('[name=reps]');
  const reps=Number(repsEl.value), kg=kgEl.value==='' ? null : Number(kgEl.value);
  if (!form.reportValidity()) return;
  if (!Number.isSafeInteger(reps) || reps < 1 || (kg!=null && (!Number.isFinite(kg)||kg<0))) return;
  return {kg,reps,note:form.querySelector('[name=note]')?.value.trim() || ''};
}
function rowList(s) {
  if (!s?.sets.length) return '<p class="tr-hint">保存后，这里会列出每一组。</p>';
  return s.sets.map((r,i)=>`<div class="tr-set"><span class="tr-set-num">${String(i+1).padStart(2,'0')}</span><div><strong>${esc(pair(r))}</strong>${r.note ? '<small>'+esc(r.note)+'</small>' : ''}</div>${btn('edit-set','修改','text-button',attr('segment',s.id)+' '+attr('set',r.id))}</div>`).join('');
}
function todayMarkup(ctx) {
  const data=ctx.store.data, seg=active(data);
  const dayExercises=[...new Set(ctx.planForDay(entry.day))];
  const segments=segmentsFor(data,entry.day,entry.exercise);
  const ordinal=seg ? segments.length-segments.findIndex(s=>s.id===seg.id) : segments.length+1;
  const currentSets=seg?.sets.length||0;
  return `<div class="tr-page">
    <header class="tr-heading"><div><p class="eyebrow tr-long-date">${esc(trainingDate(entry.day))}</p><div class="tr-titlebar"><h1 class="page-heading">今日训练</h1>${btn('choose-date',shortDay(entry.day)+' ▾','tr-date-short','aria-label="训练日 '+esc(entry.day)+'，补录或改日期"')}</div></div>${btn('import','粘贴导入','secondary')}</header>
    ${entry.crossed ? '<div class="callout tr-inline-notice"><strong>训练日已经切换</strong><p>未保存的一组仍在。选好归属日，再继续记。</p>'+btn('keep-day','记在 '+entry.day,'secondary')+' '+btn('use-day','记在 '+ctx.day,'primary')+'</div>' : ''}
    <div class="tr-date-line"><span>训练日 <b>${esc(entry.day)}</b></span>${btn('choose-date','补录或改日期','text-button')}</div>
    <div class="tr-plan-strip"><small>当日计划</small>${dayExercises.length ? dayExercises.map(n=>btn('pick-action',n,entry.exercise===n?'tr-chip selected':'tr-chip',attr('name',n))).join('') : '<span class="tr-hint">暂无安排</span>'}${btn('templates','训练模板','text-button')}</div>
    ${pausedInputs.map((draft,i)=>btn('restore-input','继续未保存的一组 · '+shortDay(draft.day)+' '+draft.exercise,'secondary',attr('index',i))).join('')}
    <section class="card tr-exercise"><div class="tr-between"><div><p class="eyebrow">当前动作</p><h2>${esc(entry.exercise || '未选择动作')}</h2></div>${btn('switch',entry.exercise?'换动作':'选择动作','secondary')}</div>
      ${entry.exercise?`${exerciseGoalsMarkup(data)}${personalBestMarkup(data)}<div class="tr-between tr-segment"><span>${labelKind(entry.kind)} · 第 ${ordinal} 轮</span>${btn('restart','重新计算','text-button')}${btn('remove-action','删除动作','text-button')}</div>`:''}</section>
    ${entry.exercise?`<form class="card tr-form" data-form="record"><div class="tr-between"><h2>第 <span class="mono">${currentSets+1}</span> 组</h2>${entry.kind==='rehab'?'<span class="pill">康复 · 不计对比</span>':''}</div>
      ${inputs(entry.values,'')}<button type="submit" class="primary tr-submit" ${entry.crossed?'disabled':''}>记一组</button>${previousRef(data)}
      <details ${entry.values.note?'open':''}><summary>本组备注</summary><label class="field"><span class="tr-sr">本组备注</span><textarea name="note" maxlength="4000" rows="2" placeholder="记录动作感受">${esc(entry.values.note)}</textarea></label></details></form>
      <section class="card"><div class="tr-between"><h2>本轮已完成</h2>${undo?.segment===seg?.id && undo ? btn('undo','撤销刚记的一组','text-button') : ''}</div>${rowList(seg)}</section>`:''}
    ${entry.exercise?btn('compare','查看动作对比','secondary tr-compare-link'):''}
  </div>`;
}

function newRecord(ctx, form) {
  if (performance.now()-lastCommit<450 || entry.crossed) return;
  const actualDay=ctx.trainingDay?.() || ctx.day;
  if (actualDay !== entry.clockDay) {entry.crossed=true;entry.clockDay=actualDay;stash();ctx.refresh();return}
  const values=readSet(form);
  if (!values || !entry.exercise) return;
  const previous=active(ctx.store.data), id=previous?.id||ctx.uid(), set={id:ctx.uid(),...values};
  const ok=ctx.store.change(data=>{
    if (!data.exercises.includes(entry.exercise)) data.exercises.push(entry.exercise);
    let seg=data.segments.find(s=>s.id===id && s.profileId===data.profile.id);
    if (!seg) {
      seg={id,profileId:data.profile.id,exercise:entry.exercise,day:entry.day,kind:entry.kind,startedAt:new Date().toISOString(),sets:[],note:''};
      data.segments.push(seg);
    }
    seg.sets.push(set);
  });
  if (!ok) return;
  lastCommit=performance.now();
  entry.segment=id; entry.values=setValues(set); entry.manual=true; entry.dirty=false;undo={segment:id,set:set.id};stash();
  ctx.toast('已记第 '+active(ctx.store.data).sets.length+' 组');ctx.refresh();
}
function undoSet(ctx) {
  const data=ctx.store.data, seg=active(data), row=seg?.sets.at(-1);
  if (!undo || row?.id!==undo.set || seg?.id!==undo.segment) {undo=null;ctx.toast('这段记录已有变更，请在列表中核对');ctx.refresh();return}
  const ok=ctx.store.change(d=>{
    const s=d.segments.find(s=>s.id===seg.id && s.profileId===d.profile.id);
    if (s?.sets.at(-1)?.id!==row.id) return;
    s.sets.pop();
    if (!s.sets.length) d.segments=d.segments.filter(item=>item.id!==s.id);
  });
  if (!ok) return;
  undo=null; entry.values={kg:row.kg??'',reps:row.reps,note:row.note||''};entry.dirty=true;
  if (!active(ctx.store.data)) entry.segment='';
  stash();ctx.toast('已撤销，数值已放回输入框');ctx.refresh();
}
function summary(s) {
  if (!s.sets.length) return '';
  const reps=s.sets[0].reps;
  if (!s.sets.every(r=>r.reps===reps)) return s.sets.map(pair).join(' · ');
  const blocks=[];
  for (const r of s.sets) {
    if (blocks.length && blocks.at(-1).kg===r.kg) blocks.at(-1).count++;
    else blocks.push({kg:r.kg,count:1});
  }
  return s.sets.length+' × '+reps+' 次 · '+blocks.map(b=>b.count+' 组 '+(b.kg==null?'未填重量':b.kg+' kg')).join('，');
}
function graphScale(all) {
  const rows=all.filter(Boolean).flatMap(s=>s.sets), max=rows.reduce((m,r)=>Math.max(m,r.kg??0),0);
  const n=Math.max(1,...all.map(s=>s?.sets.length||0));
  const base=10**Math.floor(Math.log10((max||3)/3));
  const step=([1,2,2.5,5,10].find(x=>x*base>=(max||3)/3)||10)*base;
  return {n,top:step*3};
}
function chart(title,s,scale) {
  if (!s) return `<article class="tr-chart"><span class="eyebrow">${title}</span><div class="tr-nochart">暂无记录</div></article>`;
  const {n,top}=scale, width=Math.max(270,54+n*36), l=37, r=16, yBase=125, height=84;
  const x=i=>n===1?(width+l-r)/2:l+8+i*(width-l-r-16)/(n-1);
  const y=v=>yBase-(v/top)*height;
  let path='',lastKnown=false;
  const pts=s.sets.map((row,i)=>{
    if(row.kg==null){lastKnown=false;return ''}
    path+=(lastKnown?' L ':' M ')+x(i)+' '+y(row.kg);lastKnown=true;
    return `<circle cx="${x(i)}" cy="${y(row.kg)}" r="4"><title>第 ${i+1} 组 · ${esc(pair(row))}</title></circle><text x="${x(i)}" y="${y(row.kg)-9}" text-anchor="middle">${row.reps}次</text>`;
  });
  const lines=Array.from({length:4},(_,i)=>{const v=i*top/3;return `<line class="tr-grid" x1="${l}" x2="${width-r}" y1="${y(v)}" y2="${y(v)}"/><text x="${l-6}" y="${y(v)+4}" text-anchor="end">${Number(v.toPrecision(5))}</text>`}).join('');
  return `<article class="tr-chart"><div class="tr-between"><h3>${title}</h3><time>${esc(s.day)}</time></div><div class="tr-chart-scroll"><svg role="img" aria-label="${esc(title+'，'+s.day+'，'+summary(s))}" viewBox="0 0 ${width} 155" style="min-width:${width}px"><text x="${l}" y="17">重量 kg</text>${lines}<path d="${path}"/>${pts.join('')}${Array.from({length:n},(_,i)=>`<text x="${x(i)}" y="146" text-anchor="middle">${i+1}组</text>`).join('')}</svg></div><details><summary>逐组数值</summary><ol>${s.sets.map(r=>'<li>'+esc(pair(r))+'</li>').join('')}</ol></details></article>`;
}
function comparisons(data, day, exercise) {
  if (!exercise) return '<p class="empty">记录一个动作后，即可查看三张逐组图。</p>';
  const result=selectComparison(data,day,exercise), scale=graphScale([result.best,result.previous,result.today]);
  const choices=p=>[...p.candidates].sort(byRecent).reverse().map(s=>{
    const amt=score(s), all=segmentsFor(data,p.day,exercise).reverse();
    const current=p.chosen?.id===s.id;
    return btn('manual-pick',(current?'已选 · ':'')+'第 '+(all.findIndex(x=>x.id===s.id)+1)+' 段 · '+s.sets.length+' 组 · '+(amt===null?'重量不完整':Number(amt.toFixed(3))+' kg'),'secondary',attr('segment',s.id)+(current?' disabled':''));
  }).join(' ');
  const pending=result.pending.map(p=>`<div class="callout tr-pick"><b>${esc(p.day)} · 请选择用于对比的正式段</b><p class="tr-hint">组数和训练量相同，或重量不完整。</p>${choices(p)}</div>`).join('');
  const anchor=representative(data,day,exercise);
  const reselect=anchor.chosen && anchor.candidates.length>1 ? `<details class="tr-pick"><summary>更改此日用于对比的训练段</summary>${choices({day,...anchor})}</details>` : '';
  return `${pending}${reselect}<div class="tr-charts">${chart('历史最重',result.best,scale)}${chart('上一次',result.previous,scale)}${chart('今天',result.today,scale)}</div><p class="tr-hint">以 ${esc(day)} 为训练日。三图共用刻度，点上标实际次数。康复段不参与对比。</p>`;
}
function historyMarkup(ctx) {
  const data=ctx.store.data, names=exercisesFor(data);
  if (!history.day) history.day=ctx.day;
  if (!history.exercise && names.length) history.exercise=entry.exercise||names[0];
  const options=names.map(n=>`<option ${history.exercise===n?'selected':''} value="${esc(n)}">${esc(n)}</option>`).join('');
  let items=own(data).filter(s=>s.sets.length && (history.mode==='date'? (!history.date||s.day===history.date) : s.exercise===history.exercise)).sort((a,b)=>b.day.localeCompare(a.day)||byRecent(a,b));
  return `<div class="tr-page">
    <header><p class="eyebrow">训练档案</p><h1 class="page-heading">历史记录</h1></header>
    <div class="tr-tabs" role="group" aria-label="历史视图">${btn('by-date','按日期',history.mode==='date'&&!history.comparison?'tr-chip selected':'tr-chip')}${btn('by-exercise','按动作',history.mode==='exercise'&&!history.comparison?'tr-chip selected':'tr-chip')}${btn('history-compare','三图对比',history.comparison?'tr-chip selected':'tr-chip')}</div>
    ${history.comparison?`<section class="card tr-form"><div class="tr-input-pair"><label class="field">动作<select name="exercise">${options}</select></label><label class="field">对比基准日<input type="date" name="chart-day" required max="9999-12-31" value="${esc(history.day)}"></label></div></section>${comparisons(data,history.day,history.exercise)}`:
      `<section class="card tr-form">${history.mode==='date'?`<label class="field">筛选训练日<input type="date" name="filter-day" max="9999-12-31" value="${esc(history.date)}"></label>${history.date?btn('all-dates','查看所有日期','text-button'):''}`:`<label class="field">选择动作<select name="exercise">${options}</select></label>`}</section>
      ${items.length?items.slice(0,history.limit).map(s=>{
        const ordered=segmentsFor(data,s.day,s.exercise).reverse(), idx=ordered.findIndex(x=>x.id===s.id)+1;
        const chosen=representative(data,s.day,s.exercise).chosen;
        return `<section class="card tr-record"><div class="tr-between"><small>${esc(s.day)} · 第 ${idx} 段</small><span class="pill">${s.kind==='rehab'?'康复':chosen?.id===s.id?'用于对比':'正式'}</span></div><h2>${esc(s.exercise)}</h2><p class="tr-record-summary">${esc(summary(s))}</p>${s.note?'<p class="tr-note">'+esc(s.note)+'</p>':''}<details><summary>${s.sets.length} 组明细与修改</summary>${rowList(s)}${btn('edit-segment','修改本段训练日、类型或备注','text-button',attr('segment',s.id))}</details>${btn('compare-record','看这个动作的对比','text-button',attr('segment',s.id))}</section>`;
      }).join(''):'<div class="card empty">此范围还没有训练记录。</div>'}${items.length>history.limit?btn('more','显示更多记录','secondary'):''}`}
  </div>`;
}

function createDialog(ctx, type, fields={}) { dialog={type,...fields}; mountDialog(ctx); }
function dismiss(ctx) { dialog=null;ctx.root.querySelector('.tr-dialog')?.remove(); }
function dialogTitle() {
  return ({switch:'选择动作',restart:'重新计算',return:'回到这个动作',replace:'切换当前输入？',date:'选择训练日',edit:'修改这一组',segment:'修改本段记录',remove:'删除当前动作？'})[dialog.type];
}
function dialogBody(ctx) {
  const data=ctx.store.data;
  switch (dialog.type) {
    case 'remove': {
      const {day,exercise,choices,dirty}=dialog;
      const options=choices.length===1 ? '<p>'+esc(choices[0].label)+'</p>' : choices.map(({value,label})=>
        `<label class="tr-remove-choice"><input type="radio" name="scope" value="${value}" ${dialog.scope===value?'checked':''}>${esc(label)}</label>`).join('');
      return `<p><strong>${esc(exercise)}</strong> · ${esc(day)}</p>
        <form class="tr-form" data-form="remove">${options}
        <p class="tr-hint">只影响这一天。${dirty?'当前未保存的输入也会清空。':''}</p>
        <button type="submit" class="primary">确认删除</button></form>`;
    }
    case 'switch': {
      const names=[...new Set([...ctx.planForDay(entry.day), ...dayRecords(data,entry.day).map(s=>s.exercise), entry.exercise].filter(Boolean))];
      return `<p class="tr-hint">可选动作 · ${names.length}</p>${names.length ? '<div class="tr-actions">'+names.map(n=>btn('choose',n,'tr-option',attr('name',n))).join('')+'</div>' : ''}
        <form class="tr-form" data-form="new-exercise"><label class="field">新动作<input name="new-name" required maxlength="100" autocomplete="off" placeholder="输入动作名称" value="${esc(dialog.name||'')}"></label><button class="secondary" type="submit">添加并使用</button></form>`;
    }
    case 'restart':
    case 'return': {
      const returning=dialog.type==='return', exercise=returning?dialog.exercise:entry.exercise;
      const latest=segmentsFor(data,entry.day,exercise)[0];
      return `<p><strong>${esc(exercise)}</strong></p><p>${returning?'继续已有记录，或从第 1 组另起一段。':'这个动作从第 1 组重新记。早先各组仍可在历史中查看和修改。'}</p>
          ${entry.dirty?'<p class="tr-hint">切换后将清空当前未保存的输入。</p>':''}<div class="tr-actions">
          ${returning && latest ? btn('resume','继续原段 · '+labelKind(latest.kind)+' · 已记 '+latest.sets.length+' 组','primary') : ''}
          ${btn('fresh','新开正式段',returning?'secondary':'primary')}${btn('rehab','新开康复段 · 不计对比','secondary')}</div>`;
    }
    case 'replace':
      return '<p>当前一组还没保存。切换后将清空输入，已经保存的组仍保留。</p>'+btn('allow-replace','切换动作','primary');
    case 'date':
      return `<form class="tr-form" data-form="date"><p class="tr-hint">选择本次录入归属的训练日，已保存的训练保留在原日期。</p><label class="field">训练日<input required type="date" max="9999-12-31" name="date" value="${esc(dialog.date||entry.day)}"></label><button class="primary" type="submit">使用这个训练日</button></form>`;
    case 'edit':
      return `<form class="tr-form" data-form="edit"><p>${esc(dialog.exercise)} · 第 ${dialog.idx+1} 组</p>${inputs(dialog.values,'')}<label class="field">组备注<textarea name="note" maxlength="4000">${esc(dialog.values.note||'')}</textarea></label><button type="submit" class="primary">保存修改</button></form>`;
    case 'segment':
      return `<form class="tr-form" data-form="segment"><p class="tr-hint">更改日期会移动这整段训练的所有组，对比会随之更新。</p><label class="field">本段训练日<input name="date" type="date" required max="9999-12-31" value="${esc(dialog.day)}"></label><label class="field">训练类型<select name="kind"><option value="formal" ${dialog.kind==='formal'?'selected':''}>正式</option><option value="rehab" ${dialog.kind==='rehab'?'selected':''}>康复</option></select></label><label class="field">段备注<textarea name="note" maxlength="4000">${esc(dialog.note||'')}</textarea></label><button type="submit" class="primary">保存本段</button></form>`;
    default: return '';
  }
}
function mountDialog(ctx) {
  ctx.root.querySelector('.tr-dialog')?.remove();
  if (!dialog) return;
  const box=document.createElement('dialog');box.className='tr-dialog';
  box.setAttribute('aria-labelledby','tr-title');
  box.innerHTML=`<div class="tr-dialog-content"><div class="tr-between"><h2 id="tr-title">${dialogTitle()}</h2>${btn('close','取消','text-button')}</div>${dialogBody(ctx)}</div>`;
  ctx.root.appendChild(box);
  box.addEventListener('cancel',()=>{dialog=null;box.remove()},{once:true});
  if (box.showModal) box.showModal(); else box.open=true;
}
function openChoice(ctx,n,forced=false) {
  if (!n) return;
  const data=ctx.store.data, recent=segmentsFor(data,entry.day,n)[0];
  if (n===entry.exercise) {entry.manual=true;stash();dismiss(ctx);return}
  if (recent) {createDialog(ctx,'return',{exercise:n});return}
  if (entry.dirty && !forced) {createDialog(ctx,'replace',{exercise:n});return}
  pointAt(ctx,entry.day,n,null);ctx.refresh();
}
function changeDay(ctx,d) {
  if (!isDay(d)) {ctx.toast('请选择有效的训练日');return}
  if (d!==entry.day && !entry.dirty) {
    entry=defaultEntry(ctx,d); undo=null; dialog=null; stash(); ctx.refresh(); return;
  }
  const values={...entry.values},keepValues=entry.dirty;
  const recent=d===entry.day?active(ctx.store.data):segmentsFor(ctx.store.data,d,entry.exercise)[0];
  const kind=d===entry.day?entry.kind:'formal';
  pointAt(ctx,d,entry.exercise,recent,kind);
  if (keepValues) {entry.values=values;entry.dirty=true;stash()}
  ctx.refresh();
}
function compare(ctx,day,name) {
  history.comparison=true;history.day=day;history.exercise=name;dialog=null;
  ctx.go('history');ctx.refresh();
}
function openEdit(ctx,sid,rid) {
  const seg=own(ctx.store.data).find(s=>s.id===sid), idx=seg?.sets.findIndex(r=>r.id===rid)??-1;
  if (!seg||idx<0)return;
  const original=seg.sets[idx];
  createDialog(ctx,'edit',{sid,rid,idx,exercise:seg.exercise,values:{...original},original:JSON.stringify(original)});
}
function persistEdit(ctx,form) {
  const values=readSet(form);if(!values)return;
  const d=dialog, seg=own(ctx.store.data).find(s=>s.id===d.sid), row=seg?.sets.find(r=>r.id===d.rid);
  if (!row || JSON.stringify(row)!==d.original) {dismiss(ctx);ctx.toast('这组已变更，请重新查看再修改');ctx.refresh();return}
  if (!ctx.store.change(data=>{
    const s=own(data).find(s=>s.id===d.sid);
    const r=s?.sets.find(r=>r.id===d.rid);
    if (r) Object.assign(r,values);
  })) return;
  if (!entry.dirty && entry.segment===seg.id && row.id===seg.sets.at(-1)?.id) entry.values=setValues(values);
  undo=null;stash();dismiss(ctx);ctx.toast('修改已保存');ctx.refresh();
}
function persistSegment(ctx,form) {
  const day=form.elements.date.value, kind=form.elements.kind.value, note=form.elements.note.value.trim(), sid=dialog.sid;
  if (!isDay(day)||!['formal','rehab'].includes(kind))return;
  const seg=own(ctx.store.data).find(s=>s.id===sid);
  if (!seg || JSON.stringify([seg.day,seg.kind,seg.note])!==dialog.original) {dismiss(ctx);ctx.toast('训练段已有变更，请重新核对');ctx.refresh();return}
  if (!ctx.store.change(data=>{const s=own(data).find(s=>s.id===sid);if(s)Object.assign(s,{day,kind,note})}))return;
  if (entry.segment===sid) {entry.day=day;entry.kind=kind;stash()}
  if (history.mode==='date'&&history.date) history.date=day;
  dismiss(ctx);ctx.toast('本段记录已更新');ctx.refresh();
}
function removalState(data) {
  const {day,exercise,segment,dirty}=entry;
  const plan=planForDate(data,day), goals=targetsForDate(data,day);
  const rounds=segmentsFor(data,day,exercise);
  return {day,exercise,segment,dirty,plan,goals,rounds};
}
function openRemoval(ctx) {
  const state=removalState(ctx.store.data);
  const {plan,exercise,rounds,segment}=state;
  const planned=plan.includes(exercise);
  const current=rounds.find(s=>s.id===segment);
  const count=rounds.reduce((n,s)=>n+s.sets.length,0);
  const choices=[];
  if(planned)choices.push({value:'plan',label:count?'仅从当日计划移除，保留已记的 '+count+' 组':'从当日计划移除这个动作'});
  else if(!current)choices.push({value:'clear',label:'清除当前选择，保留已有记录'});
  if(current && (planned || rounds.length>1)){
    choices.push({value:'round',label:'仅删除当前这轮的 '+current.sets.length+' 组'});
  }
  if(count){
    const label=planned?'移除当日安排并删除该动作的全部 '+count+' 组':'删除该动作当日全部 '+count+' 组';
    choices.push({value:'day',label});
  }
  createDialog(ctx,'remove',{...state,choices,scope:choices[0].value,original:JSON.stringify(state)});
}
function confirmRemoval(ctx) {
  const {day,exercise,scope,segment,original}=dialog;
  let stale=false;
  const saved=ctx.store.change(data=>{
    const state=removalState(data);
    if(JSON.stringify(state)!==original){stale=true;return}
    const {plan,goals,rounds}=state;
    if((scope==='plan'||scope==='day') && plan.includes(exercise)){
      // Override just this date, including an explicit rest day when the last action goes.
      data.dayPlans[day]=plan.filter(name=>name!==exercise);
      const remaining=goals.filter((_,i)=>plan[i]!==exercise);
      if(remaining.some(Boolean))data.dayTargets[day]=remaining;
      else delete data.dayTargets[day];
    }
    if(scope!=='round' && scope!=='day')return;
    const removed=rounds.filter(s=>scope==='day'||s.id===segment);
    const ids=new Set(removed.map(s=>s.id));
    data.segments=data.segments.filter(s=>!ids.has(s.id));
    const key=pickKey(day,exercise);
    if(ids.has(data.picks[key]))delete data.picks[key];
    for(const s of removed){
      const receipt=s.id.match(/^(paste-[a-z0-9]+-[a-z0-9]+-[a-z0-9]+)-a\d+$/)?.[1];
      if(receipt && !data.segments.some(other=>other.id.startsWith(receipt+'-a')))delete data.imports[receipt];
    }
  });
  if(!saved){ctx.toast('未能保存删除操作，请重试');return}
  if(stale){dismiss(ctx);ctx.refresh();ctx.toast('安排或记录已有更新，请重新核对');return}
  const data=ctx.store.data;
  const names=ctx.planForDay(day);
  const next=names.find(name=>name!==exercise) || dayRecords(data,day).find(s=>s.exercise!==exercise)?.exercise || names[0] || '';
  pointAt(ctx,day,next,segmentsFor(data,day,next)[0]);
  ctx.refresh();
  ctx.toast({plan:'已从当日计划移除',clear:'已清除当前选择',round:'已删除本轮记录',day:'已删除该动作的当日记录'}[scope]);
}
function onAction(ctx,b) {
  const {tr:a,name,segment:sid,set:rid}=b.dataset, data=ctx.store.data;
  if (a==='close') return dismiss(ctx);
  if (a==='remove-action') return openRemoval(ctx);
  if (a==='switch'||a==='restart') return createDialog(ctx,a);
  if (a==='restore-input') {
    const saved=pausedInputs.splice(Number(b.dataset.index),1)[0];
    if(!saved)return;
    parkInput();entry=saved;entry.manual=true;undo=null;dialog=null;stash();ctx.refresh();return;
  }
  if (a==='templates') return ctx.openTemplates('day',entry.day);
  if (a==='import') {dialog=null;return ctx.openImport()}
  if (a==='choose-date') return createDialog(ctx,'date');
  if (a==='keep-day'||a==='use-day') return changeDay(ctx,a==='keep-day'?entry.day:ctx.day);
  if (a==='choose'||a==='pick-action') return openChoice(ctx,name);
  if (a==='allow-replace') return openChoice(ctx,dialog.exercise,true);
  if (a==='fresh'||a==='rehab'||a==='resume') {
    const exercise=dialog.exercise||entry.exercise;
    const seg=a==='resume'?segmentsFor(data,entry.day,exercise)[0]:null;
    pointAt(ctx,entry.day,exercise,seg,a==='rehab'?'rehab':'formal');
    ctx.refresh();return;
  }
  if(a==='undo')return undoSet(ctx);
  if(a==='edit-set')return openEdit(ctx,sid,rid);
  if(a==='edit-segment'){
    const s=own(data).find(s=>s.id===sid);
    if(s)createDialog(ctx,'segment',{sid,day:s.day,kind:s.kind,note:s.note,original:JSON.stringify([s.day,s.kind,s.note])});
    return;
  }
  if(a==='compare')return compare(ctx,entry.day,entry.exercise);
  if(a==='compare-record'){const s=own(data).find(s=>s.id===sid);if(s)return compare(ctx,s.day,s.exercise)}
  if(a==='manual-pick'){
    const s=own(data).find(s=>s.id===sid);
    if(s && representative(data,s.day,s.exercise).candidates.some(c=>c.id===sid)){
      if(!ctx.store.change(d=>{d.picks??={};d.picks[pickKey(s.day,s.exercise)]=s.id}))return;
    }
  } else if(a==='by-date'||a==='by-exercise'){history.mode=a==='by-date'?'date':'exercise';history.comparison=false;history.limit=12}
  else if(a==='history-compare'){history.comparison=true;history.day=ctx.day}
  else if(a==='all-dates')history.date='';
  else if(a==='more')history.limit+=12;
  else return;
  ctx.refresh();
}
function onSubmit(ctx,e) {
  const f=e.target;
  if(!f.matches('form[data-form]') || !f.closest('.tr-page,.tr-dialog'))return;
  e.preventDefault();
  if(f.dataset.form==='record')return newRecord(ctx,f);
  if(f.dataset.form==='remove' && dialog?.type==='remove')return confirmRemoval(ctx);
  if(f.dataset.form==='edit')return persistEdit(ctx,f);
  if(f.dataset.form==='segment')return persistSegment(ctx,f);
  if(f.dataset.form==='date')return changeDay(ctx,f.elements.date.value);
  if(f.dataset.form==='new-exercise'){
    const n=f.elements['new-name'].value.trim();
    if(!n){ctx.toast('请输入动作名称');return}
    if(!ctx.store.data.exercises.includes(n)&&!ctx.store.change(d=>{if(!d.exercises.includes(n))d.exercises.push(n)}))return;
    if(n===entry.exercise){dismiss(ctx);ctx.refresh();return}
    openChoice(ctx,n);
  }
}
let bindings;
function mount(ctx,view) {
  ctx={...ctx,day:ctx.trainingDay?.() || ctx.day};
  init(ctx); bindings?.abort(); bindings=new AbortController();
  const opts={signal:bindings.signal};
  ctx.root.innerHTML=view==='today'?todayMarkup(ctx):historyMarkup(ctx);
  mountDialog(ctx);
  ctx.root.addEventListener('click',e=>{
    const b=e.target.closest('button[data-tr]');
    if(b && ctx.root.contains(b))onAction(ctx,b);
  },opts);
  ctx.root.addEventListener('submit',e=>onSubmit(ctx,e),opts);
  ctx.root.addEventListener('input',e=>{
    const el=e.target, f=el.closest('form');
    if(!f?.closest('.tr-page,.tr-dialog'))return;
    if(f.dataset.form==='remove' && dialog?.type==='remove')dialog.scope=el.value;
    if(f.dataset.form==='record' && ['kg','reps','note'].includes(el.name)){entry.values[el.name]=el.value;entry.dirty=true;stash()}
    if(f.dataset.form==='edit' && dialog?.type==='edit')dialog.values[el.name]=el.value;
    if(f.dataset.form==='segment' && dialog?.type==='segment')dialog[el.name==='date'?'day':el.name]=el.value;
    if(f.dataset.form==='date' && dialog?.type==='date')dialog.date=el.value;
    if(f.dataset.form==='new-exercise' && dialog?.type==='switch')dialog.name=el.value;
  },opts);
  ctx.root.addEventListener('change',e=>{
    const el=e.target;
    if(view!=='history'||!el.closest('.tr-page'))return;
    if(el.name==='exercise')history.exercise=el.value;
    else if(el.name==='chart-day'&&isDay(el.value))history.day=el.value;
    else if(el.name==='filter-day'&&(isDay(el.value)||el.value===''))history.date=el.value;
    else return;
    history.limit=12;ctx.refresh();
  },opts);
}
export const renderToday=ctx=>mount(ctx,'today');
export const renderHistory=ctx=>mount(ctx,'history');
