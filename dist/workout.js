// A workout can contain several exercises and several rounds of the same exercise.
export function workoutForDay(data, day) {
  const open = Object.entries(data.workouts || {}).filter(([, item]) => item.day === day && !item.endedAt);
  open.sort(([, a], [, b]) => b.startedAt.localeCompare(a.startedAt));
  return open[0]?.[0] || '';
}

export function formatDuration(seconds) {
  const n = Math.max(0, Math.floor(seconds));
  const fields = [Math.floor(n / 60) % 60, n % 60];
  if (n >= 3600) fields.unshift(Math.floor(n / 3600));
  return fields.map(value => String(value).padStart(2, '0')).join(':');
}

export function workoutSummary(data, id, now = Date.now()) {
  const workout = data.workouts?.[id];
  const segments = workout ? data.segments.filter(s => s.profileId === data.profile.id &&
    s.workoutId === id && s.day === workout.day && s.sets.length) : [];
  const exercises = new Set(segments.map(s => s.exercise)).size;
  const sets = segments.reduce((sum, s) => sum + s.sets.length, 0);
  const reps = segments.reduce((sum, s) => sum + s.sets.reduce((n, row) =>
    n + row.reps + (row.second?.reps || 0), 0), 0);
  const end = workout?.endedAt ? Date.parse(workout.endedAt) : now;
  const seconds = workout ? Math.max(0, Math.floor((end - Date.parse(workout.startedAt)) / 1000)) : 0;
  return {segments, exercises, sets, reps, seconds};
}

export function removeEmptyWorkout(data, id) {
  if (id && data.workouts?.[id] && !data.segments.some(s => s.workoutId === id && s.sets.length)) {
    delete data.workouts[id];
  }
}

// Only the scheduled number of formal sets counts towards plan completion.
// Additional sets remain visible in the exercise total and workout summary.
export function planProgress(data, day, names, goals) {
  const items = new Map();
  for (const name of names) items.set(name, {count:0, target:0});
  for (const goal of goals) {
    if (!goal || goal.phase === 'warmup' || !items.has(goal.exercise)) continue;
    items.get(goal.exercise).target += Number(goal.target.match(/^\s*(\d+)\s*组/)?.[1] || 0);
  }
  let total = 0, completed = 0, logged = 0;
  for (const s of data.segments) {
    if (s.day !== day || s.profileId !== data.profile.id || s.kind !== 'formal') continue;
    logged += s.sets.length;
    const item = items.get(s.exercise);
    if (item) item.count += s.sets.length;
  }
  for (const item of items.values()) {
    total += item.target;
    completed += Math.min(item.count, item.target);
  }
  return {items, total, completed, logged};
}

export function nextExercise(progress, exercise) {
  const names = [...progress.items.keys()];
  const index = names.indexOf(exercise);
  const others = [...names.slice(index + 1), ...names.slice(0, index)];
  return others.find(name => {
    const {target, count} = progress.items.get(name);
    return target ? count < target : count === 0;
  });
}

// A rest deadline belongs to this device, login and saved set. Other phones
// receive the workout and its sets, without starting a second alarm.
const restKey = user => 'training-journal.rest.v1.' + encodeURIComponent(user);

function saveTimer(user, value) {
  try {
    if (value) localStorage.setItem(restKey(user), JSON.stringify(value));
    else localStorage.removeItem(restKey(user));
  } catch { /* Recording a set is independent of optional timer storage. */ }
}

export function startRest(user, seconds, workoutId, setId) {
  saveTimer(user, seconds > 0 ? {workoutId, setId, until:Date.now() + seconds * 1000} : null);
}

function readTimer(user) {
  try {
    const timer = JSON.parse(localStorage.getItem(restKey(user)));
    if (timer && Number.isFinite(timer.until) && timer.workoutId && timer.setId) return timer;
  } catch { /* Ignore unreadable old timer values. */ }
  return null;
}

export function adjustRest(user, seconds) {
  const timer = readTimer(user);
  if (!timer) return;
  if (!seconds) return saveTimer(user, null);
  timer.until += seconds * 1000;
  saveTimer(user, timer);
}

export function cancelRest(user, setId) {
  if (!setId || readTimer(user)?.setId === setId) saveTimer(user, null);
}

export function bindWorkoutClock(ctx, signal) {
  const clock = ctx.root.querySelector('[data-workout-clock]');
  if (!clock) return;
  const id = clock.dataset.workoutClock;
  const user = ctx.store.username;
  const start = Date.parse(ctx.store.data.workouts[id].startedAt);
  const bar = ctx.root.querySelector('[data-rest-bar]');
  const time = bar.querySelector('time');
  let task;
  function tick() {
    clearTimeout(task);
    if (!clock.isConnected || signal.aborted) return;
    const now = Date.now();
    clock.textContent = formatDuration((now - start) / 1000);
    const timer = readTimer(user);
    bar.hidden = !timer || timer.workoutId !== id || timer.until <= now;
    if (!bar.hidden) {
      time.textContent = formatDuration(Math.ceil((timer.until - now) / 1000));
    } else if (timer?.workoutId === id && !document.hidden) {
      saveTimer(user, null);
      if (now - timer.until < 60000) {
        ctx.toast('休息结束，可以开始下一组');
        navigator.vibrate?.([180, 100, 180]);
      }
    }
    if (!document.hidden) task = setTimeout(tick, 500);
  }
  signal.addEventListener('abort', () => clearTimeout(task), {once:true});
  document.addEventListener('visibilitychange', tick, {signal});
  window.addEventListener('pageshow', tick, {signal});
  ctx.root.addEventListener('click', e => {
    const button = e.target.closest('[data-rest-offset]');
    if (button) { adjustRest(user, Number(button.dataset.restOffset)); tick(); }
  }, {signal});
  tick();
}
