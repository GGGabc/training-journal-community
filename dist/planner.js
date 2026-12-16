import {trainingRow, reorderTargets, planForDate, targetsForDate} from './store.js?v=workout120';
import {dayTemplates, weekDates, editGoal, goalText, openTemplateScope, saveWeekAsTemplate} from './templates.js?v=workout120';
import {planProgress} from './workout.js?v=workout120';

const days = ['周一','周二','周三','周四','周五','周六','周日'];
let owner, selected, repeat = false, sorting = false;

function source(data, date, index, weekly) {
  const override = !weekly && Object.hasOwn(data.dayPlans,date);
  const names = override ? data.dayPlans[date] : data.plan[index];
  const targets = reorderTargets(override ? data.dayTargets[date] : data.weekTargets[index], names);
  return {names:[...names],targets,override};
}

export function writePlan(data, date, index, weekly, {names,targets}) {
  const key = weekly ? index : date;
  const plans = weekly ? data.plan : data.dayPlans;
  const goals = weekly ? data.weekTargets : data.dayTargets;
  plans[key] = [...names];
  if (targets?.some(Boolean)) goals[key] = targets.slice();
  else delete goals[key];
}

export function weeklyStats(data, today) {
  return weekDates(today).map((date,i)=>{
    const names=planForDate(data,date);
    const progress=planProgress(data,date,names,targetsForDate(data,date));
    return {day:days[i],date,names,...progress};
  });
}

export function weekSummary(ctx) {
  const rows=weeklyStats(ctx.store.data,ctx.day);
  const planned=rows.filter(r=>r.names.length).length;
  const actual=rows.filter(r=>r.logged).length;
  const finished=rows.filter(r=>r.items.size && [...r.items.values()].every(item=>item.count>0 && item.count>=item.target)).length;
  const sets=rows.reduce((n,r)=>n+r.logged,0);
  const active=rows.filter(r=>r.names.length || r.logged);
  const lines=active.map(r=>`<div class="list-row"><strong>${r.day}</strong>
    <span>${r.names.length ? ctx.esc(r.names[0])+(r.names.length>1?' 等 '+r.names.length+' 项':'') : '临时训练'}</span>
    <small>${r.total?'计划内 '+r.completed+'/'+r.total+' 组':r.logged?'已记 '+r.logged+' 组':'未记录'}</small></div>`).join('');
  return `<section class="card"><div class="between"><h2>本周训练</h2><button class="ghost" data-go="plan">安排训练 ›</button></div>
    <div class="week-totals"><div>计划天数<b>${planned}</b></div><div>实练天数<b>${actual}</b></div><div>正式组数<b>${sets}</b></div></div>
    ${planned?`<p class="muted small">已完成 ${finished} / ${planned} 天计划</p>`:''}
    ${lines ? `<div class="week-log">${lines}</div>` : '<p class="muted small">还没有本周安排，可以直接套用日模板。</p>'}</section>`;
}

export function renderPlan(ctx) {
  const {root,store,ask,toast,refresh,esc,icon,go,day}=ctx;
  const dates=weekDates(day);
  if(owner!==store){owner=store;selected=dates.indexOf(day);repeat=false;sorting=false}
  const index=selected, date=dates[index], weekly=repeat;
  const data=store.data, templates=dayTemplates(data);
  const rows=dates.map((d,i)=>source(data,d,i,weekly));
  const raw=rows[index];
  const schedule=rows.map(r=>trainingRow(r.names,r.targets));
  const {names,targets,indices}=schedule[index];
  const week=days.map((n,i)=>{
    const count=schedule[i].names.length;
    return `<button data-day="${i}" aria-label="${n}，${count} 个动作" aria-pressed="${i===index}">
      <strong>${n.slice(1)}</strong><span class="day-count">${count?count+'项':'休'}</span></button>`;
  }).join('');
  const action=(key,title,idx,glyph,disabled=false)=>`<button class="icon-action" data-order="${key}" data-index="${idx}" aria-label="${title}${esc(names[idx])}" ${disabled?'disabled':''}>${icon(glyph)}</button>`;
  const items=names.map((n,i)=>`<li><button class="goal-link" data-plan-goal="${i}"><span>${esc(n)}</span><span>${esc(goalText(targets[i]))} ›</span></button>
    ${sorting?'<div class="row">'+action('up','上移',i,'up',i===0)+action('down','下移',i,'down',i===names.length-1)+action('remove','移除',i,'remove')+'</div>':''}</li>`).join('');
  const options=templates.map((t,i)=>`<option value="${i}">${esc(t.name)} · ${t.days[0].length} 项</option>`).join('');
  const known=new Set([...data.exercises,...templates.flatMap(t=>t.days[0])]);
  const scope=weekly?'每周'+days[index].slice(1):date.slice(5).replace('-','/')+' '+days[index];
  root.innerHTML=`<div class="narrow stack"><header class="page-heading"><h1>每周计划</h1><button class="ghost" data-go="me">返回我的</button></header>
    <div class="template-tabs" role="group" aria-label="计划范围"><button data-repeat="no" aria-pressed="${!weekly}">本周安排</button><button data-repeat="yes" aria-pressed="${weekly}">每周重复</button></div>
    <section class="card stack">
    <p class="muted small">${weekly?'每周沿用，单独调整过的日期优先。':dates[0]+' 至 '+dates[6]+' · 修改只在本周生效'}</p>
    <div class="week-strip" role="group" aria-label="选择星期">${week}</div>
    <div class="between"><h2>${scope}</h2>${names.length?`<button class="ghost" id="edit-order">${sorting?'完成编辑':'编辑顺序'}</button>`:''}</div>
    <form id="day-template" class="inline-form"><label class="field">日模板<select name="choice" required><option value="" selected disabled>选择日模板</option>${options}<option value="off">休息日</option></select></label><button class="secondary">套用</button></form>
    ${items?`<ol class="plan-list">${items}</ol>`:'<p class="empty">当天未安排动作，可以留作休息日。</p>'}
    <form id="add-action" class="inline-form"><label class="field">添加动作<input name="exercise" maxlength="80" required list="known-exercises" placeholder="输入或选择动作" autocomplete="off"></label><datalist id="known-exercises">${[...known].map(n=>`<option value="${esc(n)}"></option>`).join('')}</datalist><button class="primary">添加到${days[index]}</button></form>
    ${!weekly&&names.length?`<form class="inline-form" id="shift-day"><label class="field">本周调课<select name="to">${days.map((d,i)=>i===index?'':`<option value="${i}">${d} · ${schedule[i].names.length+' 项'}</option>`).join('')}</select></label><button class="secondary">移至这天</button></form>`:''}
    ${raw.override?'<button class="ghost" id="restore-repeat">恢复当天的每周安排</button>':''}
    </section>
    <div class="row"><button class="secondary" id="week-templates">使用周模板</button><button class="ghost" id="save-week">存为周模板</button></div></div>`;

  // A dialog can remain open while another device changes the plan.
  function change(edit,message,also=-1) {
    let stale=false;
    const ok=store.change(d=>{
      const changed=i=>JSON.stringify(rows[i])!==JSON.stringify(source(d,dates[i],i,weekly));
      if(changed(index) || (also>=0 && changed(also))){stale=true;return}
      edit(d);
    });
    if(!ok)return toast('未能保存计划，请检查同步状态');
    if(!stale && also>=0)selected=also;
    refresh();
    toast(stale?'计划已更新，请核对后再修改':message);
  }
  function update(edit,message) {
    change(d=>{
      const row=source(d,date,index,weekly);
      edit(row,d);
      writePlan(d,date,index,weekly,row);
    },message);
  }
  root.querySelector('[data-go]').onclick=()=>go('me');
  root.querySelectorAll('[data-repeat]').forEach(b=>b.onclick=()=>{repeat=b.dataset.repeat==='yes';sorting=false;refresh()});
  root.querySelectorAll('[data-day]').forEach(b=>b.onclick=()=>{selected=Number(b.dataset.day);sorting=false;refresh()});
  root.querySelector('#week-templates').onclick=()=>{openTemplateScope('week',day,'plan',weekly);go('templates')};
  root.querySelector('#save-week').onclick=()=>saveWeekAsTemplate(ctx,weekly);
  const sort=root.querySelector('#edit-order');
  if(sort)sort.onclick=()=>{sorting=!sorting;refresh()};
  root.querySelectorAll('[data-plan-goal]').forEach(b=>b.onclick=()=>{
    const i=Number(b.dataset.planGoal);
    editGoal(ctx,names[i],targets[i],goal=>update(row=>{row.targets[indices[i]]=goal},'目标已保存'));
  });
  root.querySelectorAll('[data-order]').forEach(b=>b.onclick=()=>{
    const i=Number(b.dataset.index), key=b.dataset.order;
    const from=indices[i], to=indices[i+(key==='up'?-1:1)];
    update(row=>{
      for(const values of [row.names,row.targets]){
        if(key==='remove')values.splice(from,1);
        else [values[from],values[to]]=[values[to],values[from]];
      }
    },key==='remove'?'已从计划移除，保留训练记录':'已调整顺序');
  });
  root.querySelector('#add-action').onsubmit=e=>{
    e.preventDefault();
    const n=e.target.elements.exercise.value.trim();
    if(!n)return toast('请填写动作');
    update((row,d)=>{row.names.push(n);row.targets.push(null);if(!d.exercises.includes(n))d.exercises.push(n)},'已添加到'+scope);
  };
  root.querySelector('#day-template').onsubmit=async e=>{
    e.preventDefault();
    const t=templates[e.target.elements.choice.value];
    if(raw.names.length && !await ask('替换'+scope+'的安排？',(t?t.name:'休息日')+'将替换原计划，保留已完成的训练。','替换'))return;
    sorting=false;
    change(d=>writePlan(d,date,index,weekly,{names:t?.days[0] || [],targets:t?.targets?.[0]}),'已安排'+scope);
  };
  const restore=root.querySelector('#restore-repeat');
  if(restore)restore.onclick=async()=>{
    if(await ask('恢复每周安排？','将移除这一天的临时调整。','恢复'))change(d=>{delete d.dayPlans[date];delete d.dayTargets[date]},'已恢复');
  };
  const shift=root.querySelector('#shift-day');
  if(shift)shift.onsubmit=async e=>{
    e.preventDefault();
    const to=Number(e.target.elements.to.value);
    if(!await ask('移到本周'+days[to]+'？',`${days[index]}改为休息。${rows[to].names.length?'目标日原有安排将被覆盖。':''}已完成的训练保留在原日期。`,'移动'))return;
    change(d=>{
      writePlan(d,dates[to],to,false,raw);
      writePlan(d,date,index,false,{names:[]});
    },'已移动到'+days[to],to);
  };
}

const measures=[['weight','体重','kg'],['fat','体脂率','%'],['waist','腰围','cm'],['chest','胸围','cm'],['arm','臂围','cm']];

export function renderMeasurements(ctx) {
  const {root,store,day,go,ask,refresh,toast}=ctx;
  const saved=store.data.measurements;
  const dates=Object.keys(saved).sort().reverse();
  const line=(date,i)=>{
    const values=saved[date];
    const cells=measures.filter(([key])=>values[key]!=null).map(([key,label,unit])=>{
      const previous=dates.slice(i+1).find(d=>saved[d][key]!=null);
      const diff=previous && +(values[key]-saved[previous][key]).toFixed(2);
      const change=previous?`<small class="muted">${diff>0?'+':''}${diff}${key==='fat'?' 个百分点':' '+unit}</small>`:'';
      return `<div class="list-row"><span>${label}</span><b>${values[key]} ${unit}</b>${change}</div>`;
    }).join('');
    return `<article class="card"><div class="between"><h2>${date}</h2><div class="row"><button class="ghost" data-load="${date}">编辑</button>
      <button class="ghost" data-delete="${date}">删除</button></div></div>${cells}</article>`;
  };
  root.innerHTML=`<div class="narrow stack"><header class="page-heading"><h1>身体记录</h1><button class="ghost" data-back>返回我的</button></header>
    <form id="measure-form" class="card stack"><label class="field">记录日期<input type="date" name="date" required value="${day}" max="${day}"></label>
    <div class="measure-grid">${measures.map(([key,label,unit])=>`<label class="field">${label} (${unit})<input type="number" name="${key}" inputmode="decimal"
      step="0.01" min="0.01" ${key==='fat'?'max="100"':''} placeholder="选填"></label>`).join('')}</div>
    <p class="muted small">每天保存一份，选择已有日期可以修改。</p><button class="primary">保存记录</button></form>
    ${dates.length?'<p class="muted small">变化值与上一条有该项数据的记录比较。</p>'+dates.map(line).join(''):'<p class="empty">还没有身体记录。</p>'}</div>`;
  root.querySelector('[data-back]').onclick=()=>go('me');
  const form=root.querySelector('#measure-form');
  function load(date) {
    form.elements.date.value=date;
    for(const [key] of measures)form.elements[key].value=saved[date]?.[key] ?? '';
  }
  load(day);
  form.elements.date.onchange=e=>load(e.target.value);
  root.querySelectorAll('[data-load]').forEach(b=>b.onclick=()=>{load(b.dataset.load);form.scrollIntoView({block:'start'})});
  function change(date,value) {
    let stale=false;
    const ok=store.change(d=>{
      if(JSON.stringify(d.measurements[date])!==JSON.stringify(saved[date])){stale=true;return}
      if(value)d.measurements[date]=value;
      else delete d.measurements[date];
    });
    if(ok)refresh();
    toast(!ok?'保存失败，请检查同步状态':stale?'记录已更新，请重新核对':value?'已保存身体记录':'已删除身体记录');
  }
  form.onsubmit=e=>{
    e.preventDefault();
    const values={};
    for(const [key] of measures)if(form.elements[key].value)values[key]=form.elements[key].valueAsNumber;
    if(!Object.keys(values).length)return toast('请至少填写一项');
    change(form.elements.date.value,values);
  };
  root.querySelectorAll('[data-delete]').forEach(b=>b.onclick=async()=>{
    if(await ask('删除身体记录？','将删除 '+b.dataset.delete+' 的身体记录，保留训练数据。','删除'))change(b.dataset.delete);
  });
}
