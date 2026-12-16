const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const modes = {single:'普通组', double:'双重量', combo:'组合动作'};

export function isAssisted(exercise = '') {
  return /辅助|助力|\bassisted\b/i.test(String(exercise).replace(/(?:无|非|不)(?:辅助|助力)/g, ''));
}

export function splitExercises(exercise = '') {
  if (typeof exercise !== 'string') return [''];
  const parts = exercise.split(/[＋+]/).map(part=>part.trim());
  return parts.length === 2 && parts.every(Boolean) ? parts : [exercise];
}

function formatPart(part, name) {
  const empty = isAssisted(name) ? '未填辅助重量' : /自重|徒手/.test(name) ? '自重' : '未填重量';
  const weight = part.kg == null ? empty : (isAssisted(name) ? '辅助 ' : '') + part.kg + ' kg';
  return `${weight} × ${part.reps ?? '—'} 次`;
}

// Plain text. The same representation is used for import reconciliation, history and today's sets.
export function formatSet(set, exercise = '') {
  if (!set.second) return formatPart(set,exercise);
  const [first] = splitExercises(exercise);
  const next = set.second.exercise;
  const a = formatPart(set, first), b = formatPart(set.second, next || first);
  return next ? `${first} ${a} ＋ ${next} ${b}`.trim() : `${a} ＋ ${b}`;
}

export function setValues(set) {
  const values = {kg:set?.kg ?? '', reps:set?.reps ?? '', note:''};
  if (set?.second) values.second = {...set.second, kg:set.second.kg ?? ''};
  return values;
}

function stepper(name, label, value, part) {
  const weight = /kg$/i.test(name);
  const step = weight ? 2.5 : 1;
  const button = (amount, prefix, symbol) => `<button type="button" data-step-field="${name}" data-delta="${amount}" aria-label="${part}${prefix}${label} ${step}">${symbol}</button>`;
  return `<div class="field"><span>${label}${weight ? ' <small>kg · 选填</small>' : ''}</span>
    <div class="set-step">${button(-step,'减少','−')}
      <input aria-label="${part}${label}" name="${name}" type="number" min="${weight?0:1}" step="${weight?'any':1}"
        inputmode="${weight?'decimal':'numeric'}" ${weight?'':'required max="'+Number.MAX_SAFE_INTEGER+'"'} placeholder="—" value="${escape(value)}">
      ${button(step,'增加','＋')}</div></div>`;
}

function half(values, exercise, second = false) {
  const label = second ? '第二段' : '第一段';
  return `<div class="tr-input-pair">
    ${stepper(second?'secondKg':'kg',isAssisted(exercise)?'辅助重量':'重量',values?.kg,label)}
    ${stepper(second?'secondReps':'reps','实际次数',values?.reps,label)}
  </div>`;
}

export function setFields(values = {}, exercise = '', goal = null) {
  const [first, secondName] = splitExercises(exercise);
  const next = values.second?.exercise || secondName || '';
  const targets = goal?.target?.match(/(\d+)\s*[＋+]\s*(\d+)/);
  let mode = 'single';
  if (values.second) mode = values.second.exercise ? 'combo' : 'double';
  else if (!values.id && (targets || secondName)) mode = secondName ? 'combo' : 'double';
  if (Object.hasOwn(modes,values.setMode)) mode = values.setMode;
  const options = Object.entries(modes).map(([key,label])=>`<option value="${key}" ${key===mode?'selected':''}>${label}</option>`).join('');
  return `<div class="set-entry">
    <label class="set-mode">记录方式<select name="setMode">${options}</select></label>
    <div class="set-half" data-set-first ${mode==='single'?'hidden':''}>
      <strong data-first-name data-name="${escape(first)}">${mode==='combo'?escape(first):'第一段'}</strong>
      ${targets?`<small>目标 ${targets[1]} 次</small>`:''}</div>
    ${half(values,first)}
    <fieldset data-set-second ${mode==='single'?'hidden disabled':''}>
      <div class="set-half"><strong>第二段</strong>${targets?`<small>目标 ${targets[2]} 次</small>`:''}</div>
      <label class="field" ${mode==='combo'?'':'hidden'}>第二个动作
        <input name="secondExercise" maxlength="128" value="${escape(next)}" autocomplete="off" required ${mode==='combo'?'':'disabled'}></label>
      ${half(values.second,mode==='combo'?next:first,true)}
      <small>两段一起保存，计为一组。</small>
    </fieldset>
  </div>`;
}

function updateSetMode(form) {
  const mode = form.elements.setMode.value;
  const second = form.querySelector('[data-set-second]');
  second.hidden = second.disabled = mode === 'single';
  form.querySelector('[data-set-first]').hidden = second.hidden;
  const first = form.querySelector('[data-first-name]');
  first.textContent = mode === 'combo' ? first.dataset.name : '第一段';
  const name = form.elements.secondExercise;
  name.disabled = name.closest('label').hidden = mode !== 'combo';
  const label = isAssisted(mode==='combo'?name.value:first.dataset.name) ? '辅助重量' : '重量';
  const kg = form.elements.secondKg;
  kg.closest('.field').querySelector('span').firstChild.textContent = label+' ';
  kg.setAttribute('aria-label','第二段'+label);
  for (const btn of kg.parentElement.querySelectorAll('button')) {
    btn.setAttribute('aria-label','第二段'+(btn.dataset.delta<0?'减少':'增加')+label+' '+Math.abs(btn.dataset.delta));
  }
}

export function bindSetFields(root, opts) {
  root.addEventListener('input', event => {
    const field = event.target;
    if (field.name==='setMode' || field.name==='secondExercise') updateSetMode(field.form);
    if (field.name==='secondExercise') field.setCustomValidity('');
  }, opts);
  root.addEventListener('click', event => {
    const step = event.target.closest('button[data-step-field]');
    if (!step || !root.contains(step)) return;
    const input = step.form.elements[step.dataset.stepField];
    const value = (input.valueAsNumber || 0) + Number(step.dataset.delta);
    input.value = Math.max(Number(input.min),Number(value.toFixed(6)));
    input.dispatchEvent(new Event('input',{bubbles:true}));
  }, opts);
}

export function draftValues(form) {
  const {kg,reps,setMode,note,secondKg,secondReps,secondExercise} = form.elements;
  const values = {kg:kg.value,reps:reps.value,setMode:setMode.value,note:note?.value || ''};
  if (setMode.value !== 'single') {
    values.second = {kg:secondKg.value,reps:secondReps.value};
    if (setMode.value==='combo') values.second.exercise=secondExercise.value;
  }
  return values;
}

export function readSet(form) {
  const {kg,reps,secondKg,secondReps,secondExercise,setMode,note} = form.elements;
  const combo = setMode.value==='combo';
  secondExercise.setCustomValidity(combo && !secondExercise.value.trim() ? '请填写第二个动作' : '');
  if (!form.reportValidity()) return;
  const part = (weight,count) => ({kg:weight.value==='' ? null : weight.valueAsNumber,reps:count.valueAsNumber});
  const values = {...part(kg,reps),note:note?.value.trim() || ''};
  if (setMode.value !== 'single') {
    values.second = part(secondKg,secondReps);
    if (combo) values.second.exercise = secondExercise.value.trim();
  }
  if (!Number.isSafeInteger(values.reps) || (values.second && !Number.isSafeInteger(values.second.reps))) return;
  return values;
}
