import { goalsForExercise, isWarmupOnly, planForDate, targetsForDate, trainingRow } from './store.js?v=workout121';

import {setFields, draftValues, readSet, setValues, formatSet, bindSetFields} from './sets.js?v=workout121';
import {workoutForDay, workoutSummary, formatDuration, planProgress, nextExercise,
  startRest, cancelRest, bindWorkoutClock, removeEmptyWorkout} from './workout.js?v=workout121';

import {bestInRound, byReps, forExercise, historyNames, personalBest, representative, score, selectComparison, trainingTotals, trendFor} from './progress.js?v=workout121';
import {isAssisted, splitExercises} from './sets.js?v=workout121';
export {personalBest, representative, selectComparison};

// The active input is device-local. Saved training always goes through the shared store.
const draftKey = account => 'training-journal.entry.account.v2.' + encodeURIComponent(account);
let entry, profileKey, lastCommit = -Infinity, undo = null;
let pausedInputs = [];
let dialog = null;
const emptyHistory = () => ({mode:'date', date:'', exercise:'', day:'', limit:12, comparison:false, weeks:4, selectedId:''});
let history = emptyHistory();
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !isNaN(new Date(s + 'T12:00:00Z')) && new Date(s + 'T12:00:00Z').toISOString().slice(0,10) === s;
const shortDay = d => d ? d.slice(5).replace('-', '/') : '';
const btn = (action, text, cls = 'secondary', attrs = '') => `<button type="button" class="${cls}" data-tr="${action}" ${attrs}>${esc(text)}</button>`;
const attr = (key, val) => `data-${key}="${esc(val)}"`;
const own = (data) => data.segments.filter(s => s.profileId === data.profile.id);
const byRecent = (a,b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')) || b.id.localeCompare(a.id);
const segmentsFor = (data, day, exercise) => own(data).filter(s => s.day === day && s.exercise === exercise && s.sets.length).sort(byRecent);
const trainingDate = d => new Intl.DateTimeFormat('zh-CN',{month:'long', day:'numeric', weekday:'short', timeZone:'UTC'}).format(new Date(d+'T12:00:00Z'));
const labelKind = kind => kind === 'rehab' ? '康复' : '正式';
const pickKey = (day, name) => day + '|' + name;


function stash() {
  const saved=pausedInputs.length?{...entry,pausedInputs}:entry;
  try { localStorage.setItem(draftKey(profileKey), JSON.stringify(saved)); } catch { /* Training can still be saved in the store. */ }
}
const validEntry = saved => saved && isDay(saved.day) && isDay(saved.clockDay) && typeof saved.exercise === 'string' && ['formal','rehab'].includes(saved.kind) && saved.values;
function dayRecords(data, day) {
  return own(data).filter(s => s.day === day && s.sets.length).sort(byRecent);
}
// A finished workout stays immutable when recording. Its rows remain editable via history.
function resumable(data, seg) {
  return seg?.workoutId && data.workouts?.[seg.workoutId]?.endedAt ? null : seg;
}
function defaultEntry(ctx, day = ctx.day) {
  const recent = resumable(ctx.store.data,dayRecords(ctx.store.data,day)[0]);
  const exercise = recent?.exercise || ctx.planForDay(day)[0] || '';
  return { clockDay:ctx.day, day, exercise, segment:recent?.id || '', kind:recent?.kind || 'formal', manual:false, dirty:false, values:setValues(recent?.sets.at(-1)), crossed:false };
}
function init(ctx) {
  const key = ctx.store.username;
  if (!entry || profileKey !== key) {
    profileKey=key; entry=defaultEntry(ctx); pausedInputs=[]; undo=null; dialog=null; lastCommit=-Infinity;
    history = emptyHistory();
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
function active(data) { return resumable(data,segmentsFor(data,entry.day,entry.exercise).find(s=>s.id===entry.segment)); }
function pointAt(ctx, day, name, seg, kind='formal') {
  seg=resumable(ctx.store.data,seg);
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
function previousSet(data) {
  const prior = selectComparison(data,entry.day,entry.exercise).previous;
  const index = active(data)?.sets.length || 0;
  if (!prior || !prior.sets[index]) return null;
  return {day:prior.day, number:index+1, set:prior.sets[index]};
}
function previousRef(data) {
  const prior = previousSet(data);
  if (!prior) return '';
  return `<div class="tr-prev-set"><span>上次第 ${prior.number} 组 · ${shortDay(prior.day)}
    <strong>${esc(formatSet(prior.set,entry.exercise))}</strong></span>${btn('use-prior','一键带入','text-button')}</div>`;
}
function bestDetails(data) {
  const best=personalBest(data,entry.day,entry.exercise);
  const markup=personalBestMarkup(best);
  if (!best) return markup;
  let open=true;
  try {open=localStorage.getItem('training-journal.best.'+profileKey)!=='closed'} catch {}
  const label=best.load>0 ? `${best.load} kg × ${best.set.reps} 次` : `最多 ${best.set.reps} 次`;
  return `<details class="tr-best-details" ${open?'open':''}>
    <summary>历史最高记录<span>${esc(label)}</span></summary>${markup}</details>`;
}
function workoutStatus(data, day) {
  const id=workoutForDay(data,day);
  if (!id) {
    const previous=Object.entries(data.workouts || {}).filter(([,w])=>w.day===day && w.endedAt)
      .sort(([,a],[,b])=>b.endedAt.localeCompare(a.endedAt))[0];
    if (!previous) return '';
    const result=workoutSummary(data,previous[0]);
    return `<p class="tr-hint">上次训练已结束 · ${result.sets} 组 · ${formatDuration(result.seconds)}<br>再次记组会开始新训练。</p>`;
  }
  return `<div class="tr-between tr-live">
    <span>本次训练 <time data-workout-clock="${esc(id)}"></time></span>${btn('finish','结束训练','text-button')}
    <div data-rest-bar hidden><span>休息 <time role="timer"></time></span>
      <button type="button" data-rest-offset="-15" aria-label="减少 15 秒">−15 秒</button>
      <button type="button" data-rest-offset="15" aria-label="增加 15 秒">+15 秒</button>
      <button type="button" data-rest-offset="0">跳过</button>
    </div></div>`;
}
function planStatus(ctx) {
  return planProgress(ctx.store.data,entry.day,ctx.planForDay(entry.day),targetsForDate(ctx.store.data,entry.day));
}
function countText(item) {
  if (!item) return '';
  return item.target ? `${item.count} / ${item.target} 组` : item.count ? `已记 ${item.count} 组` : '未开始';
}
function exerciseList(progress) {
  const chips=[...progress.items].map(([name,item])=>{
    const classes=['tr-chip'];
    if (name===entry.exercise) classes.push('selected');
    if (item.target && item.count>=item.target) classes.push('tr-done');
    return btn('pick-action',name,classes.join(' '),attr('name',name));
  });
  const status=progress.total ? ` · ${progress.completed} / ${progress.total} 组` : chips.length?'':' · 暂无安排';
  return `<div class="tr-plan-strip"><small>当日计划${status}</small>
    ${btn('templates','训练模板','text-button')}
    ${chips.length?`<div class="tr-plan-options">${chips.join('')}</div>`:''}
    </div>`;
}
function nextAction(progress) {
  const item=progress.items.get(entry.exercise);
  if (!item?.target || item.count<item.target || entry.kind!=='formal') return '';
  const next=nextExercise(progress,entry.exercise);
  return `<div class="tr-between tr-next"><span>已达 ${item.target} 组目标，可加组</span>
    ${next ? btn('next-exercise','下一项 · '+next,'secondary',attr('name',next)) : ''}</div>`;
}
function personalBestMarkup(best) {
  const label = '<span>历史最高记录</span>';
  if (!best) return `<p class="tr-personal-best">${label}<span>暂无正式组记录</span></p>`;
  const rows = best.sets.map((set, index) => {
    const value = esc(formatSet(set,entry.exercise));
    const result = set === best.set || set.second === best.set ? `<strong>${value}</strong>` : `<span>${value}</span>`;
    return `<li><span>第 ${index + 1} 组</span>${result}</li>`;
  });
  const criterion = best.sets.some(row => row.second?.exercise) ? '<span>按首个动作排名</span>' : '';
  const count = best.load > 0 ? '' :
    `<span>${best.assisted ? '辅助动作 · ' : ''}单组最多 ${esc(best.set.reps)} 次</span>`;
  return `<div class="tr-personal-best">${label}<time datetime="${esc(best.day)}">${esc(best.day)}</time>
    <span class="tr-best-count">共 ${best.sets.length} 组</span>${criterion}${count}
    <ol class="tr-best-sets" aria-label="历史最高记录当轮各组">${rows.join('')}</ol></div>`;
}
function exerciseGoalsMarkup(data) {
  const goals = goalsForExercise(data, entry.day, entry.exercise);
  if (!goals.length) return '';
  const rows = goals.map(goal => `<li><span>${goal.phase === 'warmup' ? '热身目标' : '正式目标'}</span><div><strong>${esc(goal.target || '组次待定')}</strong>${goal.note ? `<small>${esc(goal.note)}</small>` : ''}</div></li>`);
  return `<ul class="tr-exercise-goals" aria-label="当日计划目标">${rows.join('')}</ul>`;
}
function rowList(s) {
  if (!s?.sets.length) return '<p class="tr-hint">保存后，这里会列出每一组。</p>';
  return s.sets.map((r,i)=>`<div class="tr-set"><span class="tr-set-num">${String(i+1).padStart(2,'0')}</span><div><strong>${esc(formatSet(r,s.exercise))}</strong>${r.note ? '<small>'+esc(r.note)+'</small>' : ''}</div>${btn('edit-set','修改','text-button',attr('segment',s.id)+' '+attr('set',r.id))}</div>`).join('');
}
function todayMarkup(ctx) {
  const data=ctx.store.data, seg=active(data);
  // Sync can replace the entire view. Only carry an open menu across a redraw
  // of the same selection, never across navigation, date changes or logins.
  const menuKey=JSON.stringify([ctx.store.username,entry.day,entry.exercise]);
  const menuOpen=ctx.root.querySelector('.tr-more[open]')?.dataset.menuKey===menuKey;
  const progress=planStatus(ctx), item=progress.items.get(entry.exercise);
  const segments=segmentsFor(data,entry.day,entry.exercise);
  const count=segments.reduce((sum,s)=>sum+(s.kind===entry.kind?s.sets.length:0),0);
  const currentProgress=item?.target && entry.kind==='formal'?'已记 '+countText(item):count?'已记 '+count+' 组':'';
  const ordinal=seg ? segments.length-segments.findIndex(s=>s.id===seg.id) : segments.length+1;
  const currentSets=seg?.sets.length||0;
  const goal=goalsForExercise(data,entry.day,entry.exercise)[0];
  const values={...entry.values};
  if (!entry.dirty && !seg && goal?.kg!=null) values.kg=goal.kg;
  return `<div class="tr-page">
    <header class="tr-heading"><div><p class="eyebrow tr-long-date">${esc(trainingDate(entry.day))}</p><div class="tr-titlebar"><h1 class="page-heading">今日训练</h1>${btn('choose-date',shortDay(entry.day)+' ▾','tr-date-short','aria-label="训练日 '+esc(entry.day)+'，补录或改日期"')}</div></div>${btn('import','粘贴导入','secondary')}</header>
    ${entry.crossed ? '<div class="callout tr-inline-notice"><strong>训练日已经切换</strong><p>未保存的一组仍在。选好归属日，再继续记。</p>'+btn('keep-day','记在 '+entry.day,'secondary')+' '+btn('use-day','记在 '+ctx.day,'primary')+'</div>' : ''}
    <div class="tr-date-line"><span>训练日 <b>${esc(entry.day)}</b></span>${btn('choose-date','补录或改日期','text-button')}</div>
    ${exerciseList(progress)}
    ${pausedInputs.map((draft,i)=>btn('restore-input','继续未保存的一组 · '+shortDay(draft.day)+' '+draft.exercise,'secondary',attr('index',i))).join('')}
    <section class="card tr-exercise"><div class="tr-between"><div><p class="eyebrow">当前动作${currentProgress?' · '+currentProgress:''}</p><h2>${esc(entry.exercise || '未选择动作')}</h2></div>${btn('switch',entry.exercise?'换动作':'选择动作','secondary')}</div>
      ${entry.exercise?`${exerciseGoalsMarkup(data)}${bestDetails(data)}<div class="tr-between tr-segment"><span>${labelKind(entry.kind)} · 第 ${ordinal} 轮</span>
        <details class="tr-more" ${attr('menu-key',menuKey)} ${menuOpen?'open':''}><summary>更多操作</summary>
        ${btn('restart','重新计算','text-button')}${btn('remove-action','删除动作','text-button')}</details></div>`:''}
      ${workoutStatus(data,entry.day)}${nextAction(progress)}</section>
    ${entry.exercise?`<form class="card tr-form" data-form="record"><div class="tr-between"><h2>第 <span class="mono">${currentSets+1}</span> 组</h2>${entry.kind==='rehab'?'<span class="pill">康复 · 不计对比</span>':''}</div>
      ${previousRef(data)}${setFields(values,entry.exercise,goal)}
      <button type="submit" class="primary tr-submit" ${entry.crossed?'disabled':''}>记一组</button>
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
  const now=new Date().toISOString();
  let workoutId='',stale=false;
  const ok=ctx.store.change(data=>{
    let seg=data.segments.find(s=>s.id===id && s.profileId===data.profile.id);
    if (previous && (!resumable(data,seg) || seg.day!==entry.day || seg.exercise!==entry.exercise ||
        seg.kind!==entry.kind || seg.sets.length!==previous.sets.length)) {stale=true;return}
    if (!data.exercises.includes(entry.exercise)) data.exercises.push(entry.exercise);
    if (!seg) {
      seg={id,profileId:data.profile.id,exercise:entry.exercise,day:entry.day,kind:entry.kind,startedAt:now,sets:[],note:''};
      data.segments.push(seg);
    }
    if (entry.day===actualDay) {
      data.workouts??={};
      workoutId=seg.workoutId && data.workouts[seg.workoutId] ? seg.workoutId : workoutForDay(data,actualDay)||ctx.uid();
      data.workouts[workoutId]??={day:actualDay,startedAt:now,endedAt:null};
      seg.workoutId=workoutId;
    }
    seg.sets.push(set);
  });
  if (!ok) return;
  if (stale) {ctx.toast('记录有更新，请核对组数后再保存');ctx.refresh();return}
  if (workoutId) {
    const data=ctx.store.data,goal=goalsForExercise(data,entry.day,entry.exercise)[0];
    startRest(ctx.store.username,goal?.restSeconds??data.preferences?.restSeconds??90,workoutId,set.id);
  }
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
    removeEmptyWorkout(d,s.workoutId);
  });
  if (!ok) return;
  cancelRest(ctx.store.username,row.id);
  undo=null; entry.values={...setValues(row),note:row.note||''};entry.dirty=true;
  if (!active(ctx.store.data)) entry.segment='';
  stash();ctx.toast('已撤销，数值已放回输入框');ctx.refresh();
}
function summary(s) {
  const rows=[];
  for (const set of s.sets) {
    const value=formatSet(set,s.exercise);
    const last=rows.at(-1);
    if(last?.value===value)last.count++;
    else rows.push({value,count:1});
  }
  return rows.map(row=>row.value+(row.count>1?' × '+row.count+' 组':'')).join(' · ');
}
function graphScale(rounds, exercise) {
  const rows=rounds.filter(Boolean).flatMap(s=>s.sets);
  const both=rows.some(row=>row.second);
  const parts=rows.flatMap(row=>row.second?[row,row.second]:[row]);
  const countOnly=splitExercises(exercise).some(byReps) || parts.some(r=>byReps(r.exercise || '')) ||
    parts.some(r=>r.kg==null) || !parts.some(r=>r.kg>0);
  const field=countOnly?'reps':'kg';
  const max=parts.reduce((m,row)=>Math.max(m,row[field]),0) || 3;
  const base=10**Math.floor(Math.log10(max/3));
  const step=([1,2,2.5,5,10].find(x=>x*base>=max/3)||10)*base;
  const n=Math.max(1,...rounds.map(s=>s?.sets.length||0));
  return {n,top:Math.max(countOnly?Math.ceil(step):step,0.001)*3,field,both};
}
function plot(rows, scale, label, exercise, trend=false) {
  const {n,top,field,both}=scale, left=39, right=16;
  const pitch=both?84:trend?60:44;
  const width=Math.max(253,left+right+n*pitch);
  const x=i=>left+(i+.5)*(width-left-right)/n;
  const y=v=>122-(v/top)*83;
  const levels=Array.from({length:4},(_,i)=>{
    const v=i*top/3;
    return `<line class="tr-grid" x1="${left}" x2="${width-right}" y1="${y(v)}" y2="${y(v)}"/><text x="${left-7}" y="${y(v)+4}" text-anchor="end">${Number(v.toPrecision(5))}</text>`;
  });
  function series(second) {
    let path='', previous=false;
    const marks=rows.map((row,i)=>{
      const part=second?row.second:row;
      if(!part){previous=false;return ''}
      const px=x(i)+(both?(second?19:-19):0), py=y(part[field]);
      path+=(previous?' L ':' M ')+px+' '+py;
      previous=true;
      const hint=trend?row.day:('第 '+(i+1)+' 组');
      const legend=trend||field==='reps'?part[field]:part.reps+'次';
      const tooltip=hint+' · '+formatSet(trend?row.best:row,exercise);
      return `<circle cx="${px}" cy="${py}" r="3.5"><title>${esc(tooltip)}</title></circle><text x="${px}" y="${py-9}" text-anchor="middle">${esc(legend)}</text>`;
    });
    return `<g class="${second?'tr-second-series':'tr-first-series'}"><path d="${path}"/>${marks.join('')}</g>`;
  }
  const ticks=Array.from({length:n},(_,i)=>`<text x="${x(i)}" y="145" text-anchor="middle">${trend?shortDay(rows[i].day):i+1+'组'}</text>`);
  const axis=field==='reps'?'次数':'重量 kg';
  return `<div class="tr-chart-scroll"><svg role="img" aria-label="${esc(label+'，'+axis)}" viewBox="0 0 ${width} 155" style="min-width:${width}px"><text x="${left}" y="16">${axis}</text>${levels.join('')}${series(false)}${both?series(true):''}${ticks.join('')}</svg></div>`;
}
function chart(title, round, scale) {
  if (!round) return `<article class="tr-chart"><span class="eyebrow">${esc(title)}</span><div class="tr-nochart">暂无记录</div></article>`;
  const {day,sets,exercise}=round;
  const values=sets.map(row=>'<li>'+esc(formatSet(row,exercise))+'</li>').join('');
  return `<article class="tr-chart"><div class="tr-between"><h3>${esc(title)}</h3><time>${esc(day)}</time></div>
    <p class="tr-high-mark">本轮最佳 · ${esc(formatSet(bestInRound(round),exercise))}</p>
    ${plot(sets,scale,title+'，'+day+'，'+summary(round),exercise)}
    <details ${scale.both||scale.field==='reps'?'open':''}><summary>逐组数值 · ${sets.length} 组</summary><ol>${values}</ol></details></article>`;
}
function pairedSet(current,previous) {
  if(!current||!previous)return '';
  const index=Math.min(current.sets.length,previous.sets.length)-1;
  const now=current.sets[index], before=previous.sets[index];
  const delta=now.reps-before.reps;
  let change='';
  if(now.kg===before.kg&&!now.second&&!before.second){
    const match=now.kg==null?'':isAssisted(current.exercise)?'同助力':byReps(current.exercise)?'':'同重量';
    change=delta?match+(delta>0?'多做 ':'少做 ')+Math.abs(delta)+' 次':'次数相同';
  }
  return `<section class="card tr-record"><div class="tr-between"><b>第 ${index+1} 组对比</b><strong>${esc(change)}</strong></div>
    <p class="tr-hint">${shortDay(previous.day)}　${esc(formatSet(before,current.exercise))}</p>
    <p class="tr-record-summary">${shortDay(current.day)}　${esc(formatSet(now,current.exercise))}</p></section>`;
}
function roundNumber(data,day,exercise,id) {
  const ordered=dayRecords(data,day).filter(s=>forExercise(s,exercise)).reverse();
  return ordered.findIndex(s=>s.id===id)+1;
}
function comparisons(data, day, exercise) {
  if (!exercise) return '<p class="empty">记录一个动作后，即可查看三张逐组图。</p>';
  const result=selectComparison(data,day,exercise,history.selectedId);
  const scale=graphScale([result.best,result.previous,result.today],exercise);
  const choices=p=>[...p.candidates].sort(byRecent).reverse().map(s=>{
    const amt=score(s), index=roundNumber(data,p.day,exercise,s.id);
    const current=p.chosen?.id===s.id;
    const amount=amt===null?trainingTotals([s]).reps+' 次':amt+' kg';
    return btn('manual-pick',(current?'已选 · ':'')+'第 '+index+' 轮 · '+s.sets.length+' 组 · '+amount,'secondary',attr('segment',s.id)+(current?' disabled':''));
  }).join(' ');
  const pending=result.pending.map(p=>`<div class="callout tr-pick"><b>${esc(p.day)} · 请选择用于对比的正式轮</b><p class="tr-hint">有多轮记录符合条件。</p>${choices(p)}</div>`).join('');
  const anchor=representative(data,day,exercise);
  const reselect=anchor.chosen && anchor.candidates.length>1 ? `<details class="tr-pick"><summary>更改该日的代表轮</summary>${choices({day,...anchor})}</details>` : '';
  const index=result.today?roundNumber(data,day,exercise,result.today.id):0;
  const selected=index?'选中日 · 第 '+index+' 轮':'选中日';
  const metric=scale.field==='reps'?'纵轴为次数，辅助重量单独列出。':'纵轴为重量，点上标注次数。';
  const segments=scale.both?'实线为第一段，虚线为第二段。':'';
  const ranking=result.best?.sets.some(s=>s.second?.exercise)?'组合按第一个动作排名。':'';
  return `${pending}${reselect}${pairedSet(result.today,result.previous)}
    <div class="tr-charts">${chart('历史最高',result.best,scale)}${chart('上一次',result.previous,scale)}${chart(selected,result.today,scale)}</div>
    <p class="tr-hint">截至 ${esc(day)} · 最高纪录统计全部正式轮。${ranking}${metric}${segments}</p>`;
}
function trend(data,day,exercise) {
  const rows=trendFor(data,day,exercise,history.weeks);
  const chips=[4,12].map(n=>btn('weeks','近 '+n+' 周',n===history.weeks?'tr-chip selected':'tr-chip',attr('weeks',n)+' aria-pressed="'+(n===history.weeks)+'"')).join('');
  const tabs=`<div class="tr-tabs" aria-label="趋势范围">${chips}</div>`;
  if(!rows.length)return tabs+'<p class="card empty">这段时间还没有该动作的正式组。</p>';
  const scale=graphScale([{sets:rows}],exercise);
  const title=scale.field==='kg'?'每日最高重量':'每日最佳组次数';
  const list=[...rows].reverse().map(row=>`<li><time>${esc(row.day)}</time><span>${esc(formatSet(row.best,exercise))}</span><span>${row.totals.sets} 组</span></li>`).join('');
  const criterion=rows.some(row=>row.best.second?.exercise)?'按组合中的第一个动作排名。':'';
  return `${tabs}<section class="tr-chart tr-trend">
    <div class="tr-between"><h3>${title}</h3><span class="tr-hint">${rows.length} 个训练日</span></div>
    ${plot(rows,scale,title,exercise,true)}<p class="tr-hint">按训练日排列。${criterion}下方列出每天的最佳组和正式总组数。</p>
    <ol class="tr-trend-list">${list}</ol></section>`;
}
function dailySummary(data,day) {
  const all=dayRecords(data,day);
  const total=trainingTotals(all);
  const info=[];
  if(total.volume)info.push('负重训练量 '+total.volume.toLocaleString('zh-CN')+' kg');
  if(total.unloaded)info.push('自重或未填重量 '+total.unloaded+' 次');
  if(total.assisted)info.push('辅助 '+total.assisted+' 次');
  if(total.rehab)info.push('康复另计 '+total.rehab+' 组');
  const ids=[...new Set(all.map(s=>s.workoutId).filter(id=>data.workouts?.[id]?.day===day))];
  const sessions=ids.sort((a,b)=>Date.parse(data.workouts[a].startedAt)-Date.parse(data.workouts[b].startedAt)).map((id,index)=>{
    const workout=data.workouts[id];
    const parts=trainingTotals(all.filter(s=>s.workoutId===id));
    const seconds=(Date.parse(workout.endedAt)-Date.parse(workout.startedAt))/1000;
    const duration=!workout.endedAt?'进行中':seconds>=0?'用时 '+formatDuration(seconds):'';
    return `<p class="tr-hint">第 ${index+1} 场 · ${parts.sets} 组${parts.rehab?' · 康复 '+parts.rehab+' 组':''}${duration?' · '+duration:''}</p>`;
  });
  return `<section class="card tr-day-totals"><div class="tr-between"><h2>${esc(day)}</h2><span>训练小结</span></div>
    <div class="tr-data-strip"><span><b>${total.exercises}</b> 个动作</span><span><b>${total.sets}</b> 正式组</span><span><b>${total.reps}</b> 次</span></div>
    ${info.length?`<p class="tr-hint">${info.join(' · ')}</p>`:''}${sessions.join('')}</section>`;
}
function historyMarkup(ctx) {
  const data=ctx.store.data;
  const weekly=data.plan.flatMap((names,i)=>trainingRow(names,data.weekTargets?.[i]).names);
  const names=[...new Set([...historyNames(data),...weekly,...ctx.planForDay(ctx.day),entry.exercise].filter(Boolean))];
  if(!history.day)history.day=ctx.day;
  if(!names.includes(history.exercise))history.exercise=entry.exercise||names[0]||'';
  const options=names.map(n=>`<option ${history.exercise===n?'selected':''} value="${esc(n)}">${esc(n)}</option>`).join('');
  const filter=`<label class="field">选择动作<select name="exercise">${options}</select></label>`;
  const mode=history.comparison?'compare':history.mode;
  const tabs=[['date','按日期','by-date'],['exercise','按动作','by-exercise'],['compare','三图对比','history-compare'],['trend','趋势','history-trend']];
  const header=`<header><p class="eyebrow">训练档案</p><h1 class="page-heading">历史记录</h1></header>
    <div class="tr-tabs tr-history-tabs" role="group" aria-label="历史视图">${tabs.map(([key,label,action])=>btn(action,label,mode===key?'tr-chip selected':'tr-chip','aria-pressed="'+(mode===key)+'"')).join('')}</div>`;
  if(mode==='compare'||mode==='trend'){
    return `<div class="tr-page">${header}<section class="card tr-form"><div class="tr-input-pair tr-history-filter">${filter}
      <label class="field">${mode==='trend'?'截止日':'对比基准日'}<input type="date" name="chart-day" required max="9999-12-31" value="${esc(history.day)}"></label></div></section>
      ${mode==='trend'?trend(data,history.day,history.exercise):comparisons(data,history.day,history.exercise)}</div>`;
  }
  const items=[];
  for(const s of own(data)){
    if(!s.sets.length)continue;
    if(mode==='date'){
      if(!history.date||s.day===history.date)items.push(s);
    }else{
      const projected=forExercise(s,history.exercise);
      if(projected)items.push(projected);
    }
  }
  items.sort((a,b)=>b.day.localeCompare(a.day)||byRecent(a,b));
  const dateFilter=`<label class="field">筛选训练日<input type="date" name="filter-day" max="9999-12-31" value="${esc(history.date)}"></label>${history.date?btn('all-dates','查看所有日期','text-button'):''}`;
  const cards=items.slice(0,history.limit).map((s,i)=>{
    const start=mode==='date'&&items[i-1]?.day!==s.day;
    const index=roundNumber(data,s.day,s.exercise,s.id);
    const chosen=representative(data,s.day,s.exercise).chosen;
    const label=s.kind==='rehab'?'康复':chosen?.id===s.id?'代表轮':'正式';
    const source=s.sourceExercise?`<small>组合动作 · ${esc(s.sourceExercise)}</small>`:'';
    const compare=s.kind==='rehab'?'':btn('compare-record','看这一轮的对比','text-button',attr('segment',s.id)+' '+attr('name',s.exercise));
    return `${start?dailySummary(data,s.day):''}<section class="card tr-record">
      <div class="tr-between"><small>${esc(s.day)} · 第 ${index} 轮</small><span class="pill">${label}</span></div>
      <h2>${esc(s.exercise)}</h2>${source}<p class="tr-record-summary">${esc(summary(s))}</p>
      ${s.note?'<p class="tr-note">'+esc(s.note)+'</p>':''}
      <details><summary>${s.sets.length} 组明细与修改</summary>${rowList(s)}${btn('edit-segment','修改本轮训练日、类型或备注','text-button',attr('segment',s.id))}</details>${compare}</section>`;
  }).join('');
  return `<div class="tr-page">${header}<section class="card tr-form">${mode==='date'?dateFilter:filter}</section>
    ${cards||'<div class="card empty">此范围还没有训练记录。</div>'}${items.length>history.limit?btn('more','显示更多记录','secondary'):''}</div>`;
}

function createDialog(ctx, type, fields={}) { dialog={type,...fields}; mountDialog(ctx); }
function dismiss(ctx) { dialog=null;ctx.root.querySelector('.tr-dialog')?.remove(); }
function dialogTitle() {
  return ({switch:'选择动作',restart:'重新计算',return:'回到这个动作',finish:'结束本次训练？',date:'选择训练日',edit:'修改这一组',segment:'修改本段记录',remove:'删除当前动作？'})[dialog.type];
}
function finishSummary(ctx) {
  const result=workoutSummary(ctx.store.data,dialog.workoutId);
  if (!result.sets) return '<p>本场训练已变更，请关闭后重试。</p>';
  const rows=new Map();
  for (const s of result.segments) rows.set(s.exercise,(rows.get(s.exercise)||0)+s.sets.length);
  return `<div class="tr-session-stats">
    <strong>${formatDuration(result.seconds)}</strong>
    <p>${result.exercises} 个动作 · ${result.segments.length} 轮 · ${result.sets} 组 · ${result.reps} 次</p></div>
    <ul class="tr-session-rows">${Array.from(rows,([name,n])=>`<li><span>${esc(name)}</span><b>${n} 组</b></li>`).join('')}</ul>
    <p class="tr-hint">${entry.dirty?'未保存的一组会暂存，不计入本次训练。':''}结束后可在历史中查看本次训练。</p>
    ${btn('confirm-finish','结束并保存','primary')}`;
}
function confirmFinish(ctx) {
  const id=dialog.workoutId;
  let ended=false;
  if (!ctx.store.change(data=>{
    const w=data.workouts?.[id];
    if (!w || w.endedAt || w.day!==entry.day) return;
    w.endedAt=new Date(Math.max(Date.now(),Date.parse(w.startedAt))).toISOString();
    ended=true;
  })) return;
  if (!ended) {dismiss(ctx);ctx.toast('本场训练已有更新，请核对历史');ctx.refresh();return}
  const result=workoutSummary(ctx.store.data,id);
  cancelRest(ctx.store.username);
  parkInput();
  pointAt(ctx,entry.day,entry.exercise,null);
  ctx.refresh();ctx.toast(`训练完成 · ${formatDuration(result.seconds)} · 共 ${result.sets} 组`);
}
function switchOption(data,name,progress,drafts) {
  const item=progress.items.get(name) || {
    count:segmentsFor(data,entry.day,name).reduce((sum,s)=>sum+s.sets.length,0),target:0
  };
  const label=(drafts.includes(name)?'暂存 · ':'')+countText(item);
  return btn('choose',name,'tr-option',`${attr('name',name)} ${attr('progress',label)} aria-label="${esc(name)}" aria-description="${esc(label)}"`);
}
function dialogBody(ctx) {
  const data=ctx.store.data;
  switch (dialog.type) {
    case 'finish': return finishSummary(ctx);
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
      const drafts=pausedInputs.filter(p=>p.day===entry.day).map(p=>p.exercise);
      const progress=planStatus(ctx);
      const names=[...new Set([...ctx.planForDay(entry.day), ...dayRecords(data,entry.day).map(s=>s.exercise), ...drafts, entry.exercise].filter(Boolean))];
      return `<p class="tr-hint">可选动作 · ${names.length}</p>${names.length ? '<div class="tr-actions">'+names.map(n=>switchOption(data,n,progress,drafts)).join('')+'</div>' : ''}
        <form class="tr-form" data-form="new-exercise"><label class="field">新动作<input name="new-name" required maxlength="100" autocomplete="off" placeholder="输入动作名称" value="${esc(dialog.name||'')}"></label><button class="secondary" type="submit">添加并使用</button></form>`;
    }
    case 'restart':
    case 'return': {
      const returning=dialog.type==='return', exercise=returning?dialog.exercise:entry.exercise;
      const latest=resumable(data,segmentsFor(data,entry.day,exercise)[0]);
      return `<p><strong>${esc(exercise)}</strong></p><p>${returning?'继续已有记录，或从第 1 组另起一段。':'这个动作从第 1 组重新记。早先各组仍可在历史中查看和修改。'}</p>
          ${entry.dirty?'<p class="tr-hint">切换后会暂存当前未保存的一组。</p>':''}<div class="tr-actions">
          ${returning && latest ? btn('resume','继续原段 · '+labelKind(latest.kind)+' · 已记 '+latest.sets.length+' 组','primary') : ''}
          ${btn('fresh','新开正式段',returning?'secondary':'primary')}${btn('rehab','新开康复段 · 不计对比','secondary')}</div>`;
    }
    case 'date':
      return `<form class="tr-form" data-form="date"><p class="tr-hint">选择本次录入归属的训练日，已保存的训练保留在原日期。</p><label class="field">训练日<input required type="date" max="9999-12-31" name="date" value="${esc(dialog.date||entry.day)}"></label><button class="primary" type="submit">使用这个训练日</button></form>`;
    case 'edit':
      return `<form class="tr-form" data-form="edit"><p>${esc(dialog.exercise)} · 第 ${dialog.idx+1} 组</p>${setFields(dialog.values,dialog.exercise)}<label class="field">组备注<textarea name="note" maxlength="4000">${esc(dialog.values.note||'')}</textarea></label><button type="submit" class="primary">保存修改</button></form>`;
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
function restoreInput(ctx,index) {
  const saved=pausedInputs.splice(index,1)[0];
  if (!saved) return;
  parkInput();entry=saved;entry.manual=true;undo=null;dialog=null;
  if (!active(ctx.store.data)) entry.segment='';
  stash();ctx.refresh();
}
function openChoice(ctx,n,quick=false) {
  if (!n) return;
  const data=ctx.store.data, recent=resumable(data,segmentsFor(data,entry.day,n)[0]);
  if (n===entry.exercise) {entry.manual=true;stash();dismiss(ctx);return}
  const draft=pausedInputs.findLastIndex(p=>p.day===entry.day && p.exercise===n);
  if (draft>=0) return restoreInput(ctx,draft);
  if (recent && (!quick || recent.kind!=='formal')) {createDialog(ctx,'return',{exercise:n});return}
  parkInput();
  pointAt(ctx,entry.day,n,recent);ctx.refresh();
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
function compare(ctx,day,name,segmentId='') {
  history.comparison=true;history.day=day;history.exercise=name;history.selectedId=segmentId;dialog=null;
  ctx.go('history');ctx.refresh();window.scrollTo(0,0);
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
    if (r) {
      Object.assign(r,values);
      if (!values.second) delete r.second;
    }
  })) return;
  if (!entry.dirty && entry.segment===seg.id && row.id===seg.sets.at(-1)?.id) entry.values=setValues(values);
  undo=null;stash();dismiss(ctx);ctx.toast('修改已保存');ctx.refresh();
}
function persistSegment(ctx,form) {
  const day=form.elements.date.value, kind=form.elements.kind.value, note=form.elements.note.value.trim(), sid=dialog.sid;
  if (!isDay(day)||!['formal','rehab'].includes(kind))return;
  const seg=own(ctx.store.data).find(s=>s.id===sid);
  if (!seg || JSON.stringify([seg.day,seg.kind,seg.note])!==dialog.original) {dismiss(ctx);ctx.toast('训练段已有变更，请重新核对');ctx.refresh();return}
  if (!ctx.store.change(data=>{
    const s=own(data).find(s=>s.id===sid);
    if (!s) return;
    if (day!==s.day && s.workoutId) {
      const old=s.workoutId;
      delete s.workoutId;
      removeEmptyWorkout(data,old);
    }
    Object.assign(s,{day,kind,note});
  }))return;
  if (day!==seg.day) for (const row of seg.sets) cancelRest(ctx.store.username,row.id);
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
  const removedSets=new Set();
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
      for (const row of s.sets) removedSets.add(row.id);
      removeEmptyWorkout(data,s.workoutId);
      const receipt=s.id.match(/^(paste-[a-z0-9]+-[a-z0-9]+-[a-z0-9]+)-a\d+$/)?.[1];
      if(receipt && !data.segments.some(other=>other.id.startsWith(receipt+'-a')))delete data.imports[receipt];
    }
  });
  if(!saved){ctx.toast('未能保存删除操作，请重试');return}
  if(stale){dismiss(ctx);ctx.refresh();ctx.toast('安排或记录已有更新，请重新核对');return}
  for (const id of removedSets) cancelRest(ctx.store.username,id);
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
  if (a==='restore-input') return restoreInput(ctx,Number(b.dataset.index));
  if (a==='finish') return createDialog(ctx,'finish',{workoutId:workoutForDay(data,entry.day)});
  if (a==='confirm-finish' && dialog?.type==='finish') return confirmFinish(ctx);
  if (a==='use-prior') {
    const prior=previousSet(data);
    if (!prior) return;
    entry.values={...setValues(prior.set),note:entry.values.note||''};
    if (!prior.set.second) entry.values.setMode='single';
    entry.manual=true;entry.dirty=true;stash();ctx.refresh();return;
  }
  if (a==='templates') return ctx.openTemplates('day',entry.day);
  if (a==='import') {dialog=null;return ctx.openImport()}
  if (a==='choose-date') return createDialog(ctx,'date');
  if (a==='keep-day'||a==='use-day') return changeDay(ctx,a==='keep-day'?entry.day:ctx.day);
  if (a==='choose'||a==='pick-action') return openChoice(ctx,name,a==='choose');
  if (a==='next-exercise') return openChoice(ctx,name,true);
  if (a==='fresh'||a==='rehab'||a==='resume') {
    const exercise=dialog.exercise||entry.exercise;
    const seg=a==='resume'?segmentsFor(data,entry.day,exercise)[0]:null;
    parkInput();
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
  if(a==='compare')return compare(ctx,entry.day,entry.exercise,entry.segment);
  if(a==='compare-record'){
    const s=own(data).find(s=>s.id===sid);
    if(s)return compare(ctx,s.day,name||s.exercise,sid);
  }
  if(a==='manual-pick'){
    const s=own(data).find(s=>s.id===sid);
    if(s && representative(data,s.day,history.exercise).candidates.some(c=>c.id===sid)){
      if(!ctx.store.change(d=>{d.picks??={};d.picks[pickKey(s.day,history.exercise)]=s.id}))return;
      if(s.day===history.day)history.selectedId=s.id;
    }
  } else if(a==='by-date'||a==='by-exercise'){
    history.mode=a==='by-date'?'date':'exercise';
    history.comparison=false;history.limit=12;history.selectedId='';
  } else if(a==='history-compare'||a==='history-trend'){
    if(!history.comparison&&history.mode!=='trend')history.day=history.mode==='date'&&history.date||ctx.day;
    history.comparison=a==='history-compare';
    if(!history.comparison)history.mode='trend';
  } else if(a==='weeks')history.weeks=Number(b.dataset.weeks)===12?12:4;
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
  const selected=ctx.root.querySelector('.tr-plan-options .selected');
  if (selected) {
    const strip=selected.parentElement;
    const left=selected.getBoundingClientRect().left-strip.getBoundingClientRect().left;
    if (left+selected.offsetWidth>strip.clientWidth) strip.scrollLeft=left-(strip.clientWidth-selected.offsetWidth)/2;
  }
  mountDialog(ctx);
  bindSetFields(ctx.root,opts);
  bindWorkoutClock(ctx,bindings.signal);
  ctx.root.querySelector('.tr-best-details')?.addEventListener('toggle',e=>{
    try { localStorage.setItem('training-journal.best.'+ctx.store.username,e.currentTarget.open?'open':'closed'); } catch {}
  },opts);
  ctx.root.addEventListener('click',e=>{
    const b=e.target.closest('button[data-tr]');
    if(b && ctx.root.contains(b))onAction(ctx,b);
  },opts);
  ctx.root.addEventListener('submit',e=>onSubmit(ctx,e),opts);
  ctx.root.addEventListener('input',e=>{
    const el=e.target, f=el.closest('form');
    if(!f?.closest('.tr-page,.tr-dialog'))return;
    if(f.dataset.form==='remove' && dialog?.type==='remove')dialog.scope=el.value;
    if(f.dataset.form==='record'){entry.values=draftValues(f);entry.dirty=true;stash()}
    if(f.dataset.form==='edit' && dialog?.type==='edit')dialog.values=draftValues(f);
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
    history.selectedId='';history.limit=12;ctx.refresh();
  },opts);
}
export const renderToday=ctx=>mount(ctx,'today');
export const renderHistory=ctx=>mount(ctx,'history');
