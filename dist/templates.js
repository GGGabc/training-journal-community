import {targetsForDate, reorderTargets, trainingRow} from './store.js?v=workout120';

const weekNames = ['周一','周二','周三','周四','周五','周六','周日'];
function routine(name, rows) {
  const goals = rows.map(([exercise, target, note]) => ({
    exercise, phase:'formal', target, ...(note ? {note} : {})
  }));
  return {kind:'day', name, days:[goals.map(g=>g.exercise)], targets:[goals]};
}

const examples = {
  day: [
    routine('Day 1 · 胸＋三头', [
      ['蝴蝶机夹胸', '4 组 × 12 次'],
      ['杠铃平板卧推', '4 组 × 10 次'],
      ['哑铃上斜推胸', '4 组 × 12 次'],
      ['双杠臂屈伸（辅助）', '4 组 × 12 次'],
      ['绳索臂屈伸', '4 组 × 15 次']
    ]),
    routine('Day 2 · 背＋二头', [
      ['直臂下压', '4 组 × 15 次'],
      ['宽距高位下拉', '4 组 × 15 次'],
      ['窄距坐姿划船', '4 组 × 15 次'],
      ['窄距高位下拉', '4 组 × 15 次'],
      ['宽距坐姿划船', '4 组 × 15 次'],
      ['双臂锤式＋双臂弯举', '4 组 ×（15＋15）次']
    ]),
    routine('Day 3 · 肩＋腿', [
      ['坐姿哑铃推肩', '4 组 × 15 次'],
      ['哑铃飞鸟', '4 组 ×（15＋20）次', '使用两个重量'],
      ['蝴蝶机反向飞鸟', '4 组 × 15 次'],
      ['哑铃高脚杯深蹲', '4 组 × 20 次'],
      ['保加利亚单腿蹲', '4 组 × 15 次'],
      ['站姿提踵', '4 组 × 20 次']
    ])
  ],
  week: [{kind:'week', name:'每周三练', days:[['卧推','坐姿划船'],[],['深蹲','硬拉'],[],['推举','高位下拉'],[],[]]}]
};
let kind = 'day', date = '', back = 'me', recurring = false, editor = null, owner = null;

export function openTemplateScope(scope, target, origin = 'me', repeat = origin === 'plan') {
  kind = scope === 'week' ? 'week' : 'day';
  date = target;
  back = ['me','today','plan'].includes(origin) ? origin : 'me';
  recurring = kind === 'week' && repeat;
  editor = null;
}

export function weekDates(day) {
  const start = new Date(day + 'T12:00:00Z');
  start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  return weekNames.map((_, index) => new Date(start.valueOf() + index * 86400000).toISOString().slice(0,10));
}
const datesFor = day => kind === 'day' ? [day] : weekDates(day);

export function dayTemplates(data) {
  return [...Object.values(data.templates).filter(t=>t.kind==='day'), ...examples.day].map(trainingTemplate);
}

export function saveWeekAsTemplate(ctx, repeat) {
  openTemplateScope('week',ctx.day,'plan',repeat);
  owner = ctx.store.username;
  const data=ctx.store.data;
  editor=makeEditor({name:'',days:targetDays(ctx,data),targets:targetRows(data)},'');
  ctx.go('templates');
}

function targetDays(ctx, data) {
  if (kind === 'week' && recurring) return data.plan.map((names,i)=>trainingRow(names,data.weekTargets[i]).names);
  return datesFor(date).map(day => ctx.planForDay(day,data));
}

function targetRows(data) {
  if (kind === 'week' && recurring) return data.plan.map((names,i)=>trainingRow(names,data.weekTargets[i]).targets);
  return datesFor(date).map(day=>targetsForDate(data,day));
}
function trainingTemplate(template) {
  if (!template.targets) return template;
  const rows = template.days.map((names,i)=>trainingRow(names,template.targets[i]));
  return {...template, days:rows.map(row=>row.names), targets:rows.map(row=>row.targets)};
}
function goalRows(template) {
  return template.days.map((names,i)=>reorderTargets(template.targets?.[i] || [],names));
}
function setTargets(map, key, row) {
  if (row.some(Boolean)) map[key] = copy(row);
  else delete map[key];
}
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const sameTemplate = (a,b) => a === b || !!(a && b && a.kind === b.kind && a.name === b.name &&
  same(a.days,b.days) && same(goalRows(a),goalRows(b)));
const copy = value => JSON.parse(JSON.stringify(value));
const list = names => names.length ? names.join('、') : '休息';
function targetName() {
  if (kind === 'day') return date;
  const days = datesFor(date);
  return recurring ? '每周重复计划' : days[0] + ' 至 ' + days[6];
}
function dayDetail(ctx, names, goals) {
  if (!goals?.some(Boolean)) return '<p class="muted">' + ctx.esc(list(names)) + '</p>';
  let phase;
  let html = '';
  names.forEach((name,i)=>{
    const goal = goals[i], next = goal?.phase || 'other';
    if (next !== phase) {
      if (phase) html += '</dl>';
      html += '<h4 class="routine-phase">' + (next === 'formal' ? '正式训练' : '其他动作') + '</h4><dl class="routine-list">';
      phase = next;
    }
    html += '<div><dt>' + ctx.esc(name) + (goal?.note ? '<small>' + ctx.esc(goal.note) + '</small>' : '') +
      '</dt><dd>' + ctx.esc(goalText(goal)) + '</dd></div>';
  });
  return html + '</dl>';
}
function preview(ctx, days, targets) {
  if (days.length === 1) return dayDetail(ctx,days[0],targets?.[0]);
  if (targets?.some(row=>row?.some(Boolean))) return days.map((items,i)=>
    '<details class="routine-week-day"><summary>' + weekNames[i] + ' · ' + (items.length ? items.length + ' 项动作' : '休息') +
    '</summary>' + dayDetail(ctx,items,targets[i]) + '</details>').join('');
  return '<dl class="template-week">' + days.map((items,i) => '<div><dt>' + weekNames[i] +
    '</dt><dd>' + ctx.esc(list(items)) + '</dd></div>').join('') + '</dl>';
}
function card(ctx, source, id, presetIndex) {
  const template = trainingTemplate(source);
  const builtin = presetIndex !== undefined, key = ctx.esc(id);
  const address = builtin ? ' data-preset="' + presetIndex + '"' : '';
  const details = preview(ctx,template.days,template.targets);
  const contents = template.targets?.some(row=>row.some(Boolean))
    ? '<details class="routine-preview"><summary>查看动作' + (template.kind === 'day' ? ' · 共 ' + template.days[0].length + ' 项' : '') +
      '</summary>' + details + '</details>' : details;
  return '<article class="card stack template-item"><h3>' + ctx.esc(template.name) + '</h3>' +
    contents + '<div class="row"><button class="primary" data-apply="' + key + '"' + address + '>套用模板</button>' +
    (builtin ? '<button class="secondary" data-adapt' + address + '>另存为我的模板</button>' :
      '<button class="secondary" data-edit="' + key + '">编辑</button><button class="ghost" data-remove="' + key + '">删除</button>') + '</div></article>';
}
export function goalText(goal) {
  const parts=[goal?.target];
  if (goal?.kg != null) parts.push(goal.kg+' kg');
  if (goal?.restSeconds != null) parts.push(goal.restSeconds ? '休息 '+goal.restSeconds+' 秒' : '不计时');
  return parts.filter(Boolean).join(' · ') || '设置目标';
}

export function editGoal(ctx, exercise, previous, save) {
  const dialog=document.createElement('dialog');
  dialog.className='restore-dialog goal-dialog';
  const [sets,reps,extra]=(previous?.target || '').match(/\d+/g) || [];
  const field=(key,title,value,min,step='1')=>`<label class="field">${title}<input name="${key}" type="number"
    inputmode="${step==='any'?'decimal':'numeric'}" min="${min}" step="${step}" value="${value??''}" placeholder="选填"></label>`;
  dialog.innerHTML=`<form class="stack"><div class="between"><h2>${ctx.esc(exercise)}</h2><button type="button" data-dismiss class="ghost">取消</button></div>
    <div class="grid2">${field('sets','目标组数',sets,1)}${field('reps','每组次数',reps,1)}</div>
    <div class="grid2">${field('kg',/辅助|助力/.test(exercise)?'辅助重量 kg':'起始重量 kg',previous?.kg,0,'any')}${field('rest','组间休息（秒）',previous?.restSeconds,0)}</div>
    <p class="muted small">休息留空时使用默认设置，填 0 关闭计时。</p>
    <details ${extra?'open':''}><summary>双重量或组合动作</summary>${field('extra','第二段次数',extra,1)}</details>
    <label class="field">动作提示<input name="note" maxlength="240" value="${ctx.esc(previous?.note || '')}" placeholder="选填"></label>
    <button class="primary" type="submit">保存目标</button></form>`;
  const form=dialog.querySelector('form');
  form.elements.rest.max=3600;
  form.elements.sets.max=500;
  form.oninput=()=>form.elements.sets.setCustomValidity('');
  form.onsubmit=e=>{
    e.preventDefault();
    const {sets,reps,extra,kg,rest,note}=Object.fromEntries(new FormData(form));
    if (!!sets!==!!reps || (extra && !sets)) {
      form.elements.sets.setCustomValidity('请同时填写组数和次数');
      form.reportValidity();return;
    }
    const target=sets ? Number(sets)+' 组 × '+(extra?'（'+Number(reps)+'＋'+Number(extra)+'）':Number(reps))+' 次' : '';
    const goal={exercise,phase:'formal',target};
    if(kg!=='')goal.kg=Number(kg);
    if(rest!=='')goal.restSeconds=Number(rest);
    if(note.trim())goal.note=note.trim();
    dialog.close();
    save(!target && kg==='' && rest==='' && !goal.note ? null : goal);
  };
  dialog.querySelector('[data-dismiss]').onclick=()=>dialog.close();
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

const parseNames=text=>text.split(/\r?\n/).map(n=>n.trim()).filter(Boolean);
function editorRows(ctx,i) {
  const names=parseNames(editor.texts[i]);
  const goals=reorderTargets(editor.targets[i] || [],names,editor.names[i]);
  return names.map((name,j)=>`<button type="button" class="goal-link" data-goal="${j}"><span>${ctx.esc(name)}</span><span>${ctx.esc(goalText(goals[j]))} ›</span></button>`).join('');
}
function editorMarkup(ctx) {
  return '<form class="card stack template-editor" data-editor><h2>' + (editor.id ? '编辑模板' : '新建模板') + '</h2>' +
    '<label class="field">模板名称<input name="name" maxlength="80" required value="' + ctx.esc(editor.name) + '"></label>' +
    '<p class="muted small">每行一个动作，留空表示休息。点下方动作可改组数、次数、重量和休息时间。</p>' +
    editor.texts.map((value,i) => '<label class="field">' + (kind === 'week' ? weekNames[i] : '动作') +
      '<textarea data-slot="' + i + '" rows="' + (kind === 'week' ? 2 : 4) + '">' + ctx.esc(value) + '</textarea></label>' +
      '<div data-goals="'+i+'">'+editorRows(ctx,i)+'</div>').join('') +
    '<div class="row"><button class="primary" type="submit">保存模板</button><button class="secondary" type="button" data-cancel>取消</button></div></form>';
}
function makeEditor(source,id) {
  const template = trainingTemplate(source);
  return {id, original:id ? copy(source) : null, name:template.name,
    texts:template.days.map(names=>names.join('\n')), names:copy(template.days), targets:copy(template.targets || [])};
}
function beginEdit(ctx, source, id = '') {
  editor=makeEditor(source,id);
  ctx.refresh();
  ctx.root.querySelector('[data-editor] input')?.focus();
}
function saveEditor(ctx) {
  const name = editor.name.trim();
  if (!name) return ctx.toast('请输入模板名称');
  const days = editor.texts.map(parseNames);
  const saved = {kind, name, days};
  const targets = days.map((names,i)=>reorderTargets(editor.targets[i] || [],names,editor.names[i]));
  if (targets.some(row=>row.some(Boolean))) saved.targets = targets;
  const id = editor.id || ctx.uid();
  let outcome = 'saved';
  const ok = ctx.store.change(data => {
    if (editor.id && !sameTemplate(data.templates[id],editor.original)) {outcome = 'changed'; return}
    if (Object.entries(data.templates).some(([key,t]) => key !== id && t.kind === kind && t.name === name)) {outcome = 'duplicate'; return}
    data.templates[id] = saved;
  });
  if (!ok) return ctx.toast('未能保存模板，请检查设备存储');
  if (outcome === 'duplicate') return ctx.toast('已有同名模板，请更换名称');
  if (outcome === 'changed') {editor = null; ctx.refresh(); return ctx.toast('模板已在其他设备更改，请重新打开')}
  editor = null; ctx.refresh(); ctx.toast('模板已保存');
}
async function apply(ctx, source, id) {
  const template = trainingTemplate(source);
  const before = copy(targetDays(ctx,ctx.store.data)), oldRows = copy(targetRows(ctx.store.data));
  const next = goalRows(template);
  const target = targetName();
  if (before.some(day=>day.length) && !(same(before,template.days) && same(oldRows,next)) &&
      !await ctx.ask('替换现有安排？',target + ' 将使用「' + template.name + '」。已完成的训练记录会保留。','替换安排')) return;
  let changed = false;
  const ok = ctx.store.change(data => {
    if (!same(targetDays(ctx,data),before) || !same(targetRows(data),oldRows) ||
        (id && !sameTemplate(data.templates[id],source))) {changed = true; return}
    if (kind === 'week' && recurring) {
      data.plan = copy(template.days);
      next.forEach((row,i)=>setTargets(data.weekTargets,i,row));
    } else datesFor(date).forEach((d,i) => {
      data.dayPlans[d] = [...template.days[i]];
      setTargets(data.dayTargets,d,next[i]);
    });
  });
  if (!ok) return ctx.toast('未能保存训练安排');
  ctx.refresh();
  ctx.toast(changed ? '安排或模板已更新，请核对后再套用' : '已套用到' + target);
}

export function renderTemplates(ctx) {
  if (owner !== ctx.store.username) {editor = null; owner = ctx.store.username}
  if (!date) date = ctx.day;
  const data = ctx.store.data, isWeek = kind === 'week', current = targetDays(ctx,data), currentTargets = targetRows(data);
  const own = Object.entries(data.templates).filter(([,t])=>t.kind === kind).sort(([,a],[,b])=>a.name.localeCompare(b.name,'zh-CN'));
  const dates = datesFor(date), hasOverride = !recurring && dates.some(day => Object.hasOwn(data.dayPlans,day));
  const scopeLabel = isWeek ? '周' : '日';
  ctx.root.innerHTML = '<div class="narrow stack"><header class="page-heading"><h1>训练模板</h1>' +
    '<button class="ghost" data-back>返回' + ({me:'我的',today:'今日',plan:'周计划'})[back] + '</button></header>' +
    '<div class="template-tabs" role="group" aria-label="模板类型">' + ['day','week'].map((t,i) =>
      '<button data-kind="' + t + '" aria-pressed="' + (t===kind) + '">' + ['日模板','周模板'][i] + '</button>').join('') + '</div>' +
    (editor ? editorMarkup(ctx) : '<section class="card stack"><h2>安排到' + (isWeek ? '哪一周' : '哪一天') + '</h2>' +
      (isWeek ? '<label class="field">生效范围<select data-target><option value="week"' + (!recurring?' selected':'') +
        '>指定一周</option><option value="repeat"' + (recurring?' selected':'') + '>每周重复</option></select></label>' : '') +
      (!recurring ? '<label class="field">' + (isWeek?'选择周内任一天':'训练日期') + '<input type="date" data-date value="' + ctx.esc(date) + '"></label>' : '') +
      '<details><summary>查看当前安排' + (isWeek && !recurring ? ' · '+targetName() : '') + '</summary>' + preview(ctx,current,currentTargets) + '</details>' +
      (hasOverride ? '<button class="ghost" data-reset>恢复使用每周计划</button>' : '') + '</section>' +
      '<section class="stack"><div class="between"><h2>我的' + scopeLabel + '模板</h2><button class="secondary" data-new>新建模板</button></div>' +
      (current.some(day=>day.length) ? '<button class="ghost" data-capture>将当前安排存为模板</button>' : '') +
      (own.length ? own.map(([id,t])=>card(ctx,t,id)).join('') : '<p class="muted">暂无保存的' + scopeLabel + '模板。</p>') + '</section>' +
      '<section class="stack"><h2>' + (isWeek?'示例周模板':'三分化日模板') + '</h2>' +
      examples[kind].map((t,i)=>card(ctx,t,'',i)).join('') + '</section>') + '</div>';
  const el = ctx.root;
  el.querySelector('[data-back]').onclick = () => {editor=null; ctx.go(back)};
  el.querySelectorAll('[data-kind]').forEach(b=>b.onclick=()=>{
    if (kind === b.dataset.kind) return;
    kind=b.dataset.kind; recurring=false; editor=null; ctx.refresh();
  });
  if (editor) {
    const form = el.querySelector('[data-editor]');
    form.elements.name.oninput = e=>{editor.name=e.target.value};
    form.querySelectorAll('[data-slot]').forEach(field=>{
      const i=Number(field.dataset.slot);
      const area=form.querySelector('[data-goals="'+i+'"]');
      field.oninput=()=>{editor.texts[i]=field.value;area.innerHTML=editorRows(ctx,i)};
      area.onclick=e=>{
        const b=e.target.closest('[data-goal]');
        if(!b)return;
        const index=Number(b.dataset.goal);
        const names=parseNames(editor.texts[i]);
        const row=reorderTargets(editor.targets[i] || [],names,editor.names[i]);
        editGoal(ctx,names[index],row[index],goal=>{
          row[index]=goal;editor.names[i]=names;editor.targets[i]=row;
          ctx.refresh();
        });
      };
    });
    form.onsubmit = e=>{e.preventDefault(); saveEditor(ctx)};
    el.querySelector('[data-cancel]').onclick=()=>{editor=null;ctx.refresh()};
    return;
  }
  const field = el.querySelector('[data-date]');
  if (field) field.onchange=()=>{
    if (!field.value || !field.validity.valid || !/^\d{4}-\d{2}-\d{2}$/.test(field.value)) {field.value=date; return}
    date=field.value; ctx.refresh();
  };
  const target = el.querySelector('[data-target]');
  if (target) target.onchange=()=>{recurring=target.value==='repeat';ctx.refresh()};
  el.querySelector('[data-new]').onclick=()=>beginEdit(ctx,{name:'',days:current.map(()=>[])});
  const capture=el.querySelector('[data-capture]');
  if (capture) capture.onclick=()=>beginEdit(ctx,{name:'',days:current,targets:currentTargets});
  el.querySelectorAll('[data-adapt]').forEach(b=>b.onclick=()=>beginEdit(ctx,examples[kind][Number(b.dataset.preset)]));
  el.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>beginEdit(ctx,data.templates[b.dataset.edit],b.dataset.edit));
  el.querySelectorAll('[data-apply]').forEach(b=>b.onclick=()=>apply(ctx,
    b.hasAttribute('data-preset') ? examples[kind][Number(b.dataset.preset)] : data.templates[b.dataset.apply], b.dataset.apply));
  el.querySelectorAll('[data-remove]').forEach(b=>b.onclick=async()=>{
    const key = b.dataset.remove, t = data.templates[key];
    if (!await ctx.ask('删除模板？','「' + t.name + '」将从模板库移除，已套用的安排会保留。','删除')) return;
    let changed = false;
    if (ctx.store.change(d=>{if (sameTemplate(d.templates[key],t)) delete d.templates[key]; else changed=true})) {
      ctx.refresh(); ctx.toast(changed ? '模板已更新，请重新核对' : '模板已删除');
    }
  });
  const reset=el.querySelector('[data-reset]');
  if (reset) reset.onclick=async()=>{
    const before=dates.map(d=>[data.dayPlans[d],data.dayTargets[d]]);
    if (!await ctx.ask('恢复每周计划？',targetName() + ' 会重新使用对应星期的动作。','恢复')) return;
    let changed = false;
    if (ctx.store.change(d=>{
      if (!same(before,dates.map(day=>[d.dayPlans[day],d.dayTargets[day]]))) {changed=true;return}
      dates.forEach(day=>{delete d.dayPlans[day]; delete d.dayTargets[day]});
    })) {ctx.refresh();ctx.toast(changed?'安排已更新，请重新核对':'已恢复每周计划')}
  };
}
