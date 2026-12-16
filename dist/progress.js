import {isAssisted, splitExercises} from './sets.js?v=workout121';

const pickKey = (day, exercise) => day + '|' + exercise;

// A combination is one logged set. A search for either movement shows only
// that part, but keeps the original set ID so editing still opens the whole set.
export function forExercise(segment, exercise) {
  if (segment.exercise === exercise) return segment;
  const [first, second] = splitExercises(segment.exercise);
  const sets = [];
  for (const row of segment.sets) {
    const name = row.second?.exercise || second;
    if (!row.second || !name) continue;
    if (exercise === first) {
      sets.push({id:row.id, note:row.note, kg:row.kg, reps:row.reps});
    } else if (exercise === name) {
      sets.push({id:row.id, note:row.note, kg:row.second.kg, reps:row.second.reps});
    }
  }
  return sets.length ? {...segment, exercise, sourceExercise:segment.exercise, sets} : null;
}

export function historyNames(data) {
  const names = new Set(data.exercises);
  for (const segment of data.segments) {
    if (segment.profileId !== data.profile.id || !segment.sets.length) continue;
    names.add(segment.exercise);
    const [first, second] = splitExercises(segment.exercise);
    for (const row of segment.sets) {
      if (row.second && (row.second.exercise || second)) {
        names.add(first);
        names.add(row.second.exercise || second);
      }
    }
  }
  return [...names];
}

function formalRounds(data, day, exercise, since = '') {
  const rounds = [];
  for (const segment of data.segments) {
    if (segment.profileId !== data.profile.id || segment.kind !== 'formal' ||
        segment.day < since || segment.day > day || !segment.sets.length) continue;
    const round = forExercise(segment, exercise);
    if (round) rounds.push(round);
  }
  return rounds;
}

export function byReps(exercise) {
  return isAssisted(exercise) || /自重|徒手/.test(exercise);
}

// Never treat resistance removed by a machine as weight lifted. An unnamed
// second part is a second load for the same movement, so both loads compete.
function peak(rounds, exercise) {
  const [first, second] = splitExercises(exercise);
  const assisted = isAssisted(first);
  const countOnly = byReps(first);
  let top = null;
  for (const round of rounds) {
    for (const row of round.sets) {
      const parts = row.second && !row.second.exercise && !second ? [row, row.second] : [row];
      for (const set of parts) {
        const load = countOnly ? 0 : set.kg ?? 0;
        const rank = top ? load - top.load || set.reps - top.set.reps ||
          round.day.localeCompare(top.round.day) : 1;
        if (rank > 0) top = {round, set, load, assisted};
      }
    }
  }
  return top;
}

export function personalBest(data, day, exercise) {
  const best = peak(formalRounds(data, day, exercise), exercise);
  if (!best) return null;
  const {round, set, load, assisted} = best;
  return {day:round.day, sets:round.sets, set, load, assisted};
}

export function bestInRound(round) {
  return peak([round],round.exercise)?.set;
}

export function trainingTotals(rounds) {
  const names = new Set();
  let sets = 0, reps = 0, volume = 0, assisted = 0, unloaded = 0, rehab = 0;
  for (const round of rounds) {
    if (round.kind === 'rehab') {
      rehab += round.sets.length;
      continue;
    }
    const [first, second] = splitExercises(round.exercise);
    names.add(round.exercise);
    for (const row of round.sets) {
      sets++;
      const parts = [[first, row]];
      if (row.second) parts.push([row.second.exercise || second || first, row.second]);
      for (const [name, part] of parts) {
        reps += part.reps;
        if (isAssisted(name)) assisted += part.reps;
        else if (!part.kg || byReps(name)) unloaded += part.reps;
        else volume += part.kg * part.reps;
      }
    }
  }
  return {exercises:names.size, sets, reps, volume:Number(volume.toFixed(3)), assisted, unloaded, rehab};
}

export function score(round) {
  const totals = trainingTotals([round]);
  return totals.unloaded || totals.assisted ? null : totals.volume;
}

function chooseFrom(formal, saved) {
  if (!formal.length) return {chosen:null, candidates:[]};
  const most = Math.max(...formal.map(s => s.sets.length));
  let candidates = formal.filter(s => s.sets.length === most);
  if (candidates.length > 1) {
    const volumes = candidates.map(score);
    if (volumes.every(v => v !== null)) {
      const largest = Math.max(...volumes);
      candidates = candidates.filter((s, i) => volumes[i] === largest);
    }
  }
  const chosen = candidates.length === 1 ? candidates[0] : candidates.find(s => s.id === saved);
  return {chosen:chosen || null, candidates};
}

export function representative(data, day, exercise) {
  const rounds = formalRounds(data, day, exercise, day);
  return chooseFrom(rounds, data.picks?.[pickKey(day, exercise)]);
}

export function selectComparison(data, day, exercise, segmentId = '') {
  const rounds = formalRounds(data, day, exercise);
  const groups = new Map();
  let previousDay = '';
  for (const round of rounds) {
    if (!groups.has(round.day)) groups.set(round.day, []);
    groups.get(round.day).push(round);
    if (round.day < day && round.day > previousDay) previousDay = round.day;
  }
  const pending = [];
  function chosenFor(date, id) {
    const list = groups.get(date) || [];
    const pinned = id && list.find(s => s.id === id);
    if (pinned) return pinned;
    const {chosen, candidates} = chooseFrom(list, data.picks?.[pickKey(date, exercise)]);
    if (!chosen && candidates.length) pending.push({day:date, candidates});
    return chosen;
  }
  return {
    today:chosenFor(day, segmentId),
    previous:previousDay ? chosenFor(previousDay) : null,
    best:peak(rounds, exercise)?.round || null,
    pending
  };
}

// Keep rest days empty instead of drawing fictitious zero-load workouts.
export function trendFor(data, day, exercise, weeks) {
  const since = new Date(day + 'T12:00:00Z');
  since.setUTCDate(since.getUTCDate() - weeks * 7 + 1);
  const start = since.toISOString().slice(0, 10);
  const dates = new Map();
  for (const round of formalRounds(data, day, exercise, start)) {
    if (!dates.has(round.day)) dates.set(round.day, []);
    dates.get(round.day).push(round);
  }
  return [...dates.keys()].sort().map(date => {
    const rounds = dates.get(date);
    const {set, load} = peak(rounds, exercise);
    return {day:date, kg:load || null, reps:set.reps, best:set, totals:trainingTotals(rounds)};
  });
}
