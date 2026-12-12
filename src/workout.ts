import { powerZone, type Settings } from './settings';

// A structured workout: a list of steps with power targets, in % of FTP or in watts.
// Synced workouts (Nolio) will be converted into this shape.

export interface Step {
  seconds: number;
  from: number; // target at the start of the step, in the workout's unit
  to?: number; // target at the end, for ramps; same as `from` when missing
  free?: boolean; // no target (free ride); from/to are 0
  part?: Step; // the done part of a step cut short by Next or Back: the full step
  cadence?: [number, number]; // prescribed cadence range in rpm (same twice for one value)
  range?: [number, number]; // a target range given by the plan (PowerLow/PowerHigh on a steady block)
  notes?: { at: number; text: string }[]; // coach notes, seconds into the step
  orig?: number; // index of this step in the plan as it was before any Next or Back
  k?: number; // intensity applied to this step during the ride (1 = as planned)
  base?: { from: number; to?: number; range?: [number, number] }; // its targets as planned, before intensity
}

/** Set a step's targets to its planned ones times `k` (the ride's intensity). */
export function scaleStep(s: Step, k: number): Step {
  if (s.free) return s;
  s.base ??= { from: s.from, to: s.to, range: s.range };
  s.from = s.base.from * k;
  if (s.base.range) s.range = [s.base.range[0] * k, s.base.range[1] * k];
  if (s.base.to !== undefined) s.to = s.base.to * k;
  s.k = k;
  return s;
}

/** Intensity +/-: the step under way and every one after it follow; done ones keep theirs. */
export function applyIntensity(w: Workout, t: number, k: number): void {
  const at = stepAt(w, t);
  if (!at) return;
  for (let i = at.index; i < w.steps.length; i++) scaleStep(w.steps[i], k);
}

export interface Workout {
  name: string;
  unit: 'ftp' | 'watts'; // 'ftp': fraction of FTP (1 = 100%); 'watts': absolute
  steps: Step[];
  test?: 'ramp' | 'ftp20' | 'cp5' | 'cpShort'; // FTP tests suggest a new FTP; CP tests show your bests
  original?: Step[]; // the plan as it was before any Next or Back (set when a ride starts)
}

/** A step's targets in watts. */
export function stepWatts(w: Workout, s: Step, ftp: number): [number, number] {
  const k = w.unit === 'ftp' ? ftp : 1;
  return [s.from * k, (s.to ?? s.from) * k];
}

/** Half-width of the target range shown on the gauge when the plan gives one number: 7% of FTP. */
export const RANGE_HALF_FTP = 0.07;

/** The range to aim for at second `t`, in watts: the plan's own range, or the target ±7% of FTP. */
export function targetRange(w: Workout, t: number, ftp: number): [number, number] | null {
  const at = stepAt(w, t);
  if (!at) return null;
  const s = w.steps[at.index];
  if (s.free) return null;
  const k = w.unit === 'ftp' ? ftp : 1;
  if (s.range) return [s.range[0] * k, s.range[1] * k];
  const mid = targetAt(w, t);
  if (mid === null) return null;
  return [mid * k - RANGE_HALF_FTP * ftp, mid * k + RANGE_HALF_FTP * ftp];
}

/** Half-width of the cadence band when the plan gives one cadence: ±5 rpm. */
export const RANGE_HALF_RPM = 5;

/** The cadence to aim for at second `t`, in rpm: the plan's own range, or its one value ±5 rpm. */
export function cadenceRange(w: Workout, t: number): [number, number] | null {
  const at = stepAt(w, t);
  const c = at ? w.steps[at.index].cadence : undefined;
  if (!c) return null;
  return c[1] > c[0] ? [c[0], c[1]] : [c[0] - RANGE_HALF_RPM, c[0] + RANGE_HALF_RPM];
}

/** A session with no targets at all (Nolio session without structured steps): ridden as a free ride. */
export const isUnstructured = (w: Workout): boolean => w.steps.every((s) => s.free);

export const totalSeconds = (w: Workout): number => w.steps.reduce((a, s) => a + s.seconds, 0);

/**
 * The planned target, second by second, as a fraction of FTP. Free steps have no
 * target: count them as the effort they usually are (the 20 min test at threshold,
 * free riding otherwise at an easy 60%).
 */
export function plannedFtpSeries(w: Workout, ftp: number): number[] {
  const out: number[] = [];
  const freeAs = w.test === 'ftp20' ? 1 : w.test === 'cp5' ? 1.2 : w.test === 'cpShort' ? 1.5 : 0.6;
  for (const s of w.steps) {
    const [a, b] = s.free ? [freeAs, freeAs] : w.unit === 'ftp' ? [s.from, s.to ?? s.from] : [s.from / ftp, (s.to ?? s.from) / ftp];
    for (let i = 0; i < s.seconds; i++) out.push(a + ((b - a) * i) / s.seconds);
  }
  return out;
}

/** Target (in the workout's unit) at second `t` of the workout, or null past the end. */
export function targetAt(w: Workout, t: number): number | null {
  let start = 0;
  for (const s of w.steps) {
    if (t < start + s.seconds) {
      const k = (t - start) / s.seconds;
      return s.from + ((s.to ?? s.from) - s.from) * k;
    }
    start += s.seconds;
  }
  return null;
}

/** The step under way at second `t`, with where it started; null past the end. */
export function stepAt(w: Workout, t: number): { index: number; start: number } | null {
  let start = 0;
  for (let i = 0; i < w.steps.length; i++) {
    if (t < start + w.steps[i].seconds) return { index: i, start };
    start += w.steps[i].seconds;
  }
  return null;
}

/**
 * Skip the rest of the current step: it ends now, so the plan, the ride clock
 * and the chart stay on the same time line. Returns false past the end.
 */
export function skipStep(w: Workout, t: number): boolean {
  const at = stepAt(w, t);
  if (!at) return false;
  w.steps.splice(at.index, 1, ...cutAt(w.steps[at.index], Math.floor(t - at.start)));
  return true;
}

/** The part of step `s` done after `done` seconds (none under a second). */
function cutAt(s: Step, done: number): Step[] {
  if (done <= 0) return [];
  const full = s.part ?? s;
  const to = s.from + ((s.to ?? s.from) - s.from) * (done / s.seconds);
  const cut: Step = { ...s, seconds: done, part: full };
  if (s.to !== undefined && to !== s.from) cut.to = to;
  return [cut];
}

const fresh = (s: Step): Step => {
  const { part, ...rest } = s.part ?? s;
  return { ...rest };
};

/**
 * Back: restart the current step from now. In its first 5 seconds, go to the
 * step before instead. The done part stays in the plan, so the ride clock and
 * the chart keep one time line.
 */
export function backStep(w: Workout, t: number): boolean {
  const at = stepAt(w, t);
  if (!at) return false;
  const cur = w.steps[at.index];
  const done = Math.floor(t - at.start);
  const replay = [fresh(cur)];
  if (done < 5 && w.original && cur.orig !== undefined) {
    // The planned step before this one, even if Next skipped it entirely.
    if (cur.orig > 0) replay.unshift(scaleStep({ ...w.original[cur.orig - 1], orig: cur.orig - 1 }, cur.k ?? 1));
  } else if (done < 5) {
    // The step before, skipping the bits left by earlier Back presses on this same step.
    let i = at.index - 1;
    while (i >= 0 && w.steps[i].part && sameStep(fresh(w.steps[i]), fresh(cur))) i--;
    if (i >= 0) replay.unshift(fresh(w.steps[i]));
  }
  w.steps.splice(at.index, 1, ...cutAt(cur, done), ...replay);
  return true;
}

/** A sample session, to preview the workout view with ?sim&workout. */
export const DEMO_WORKOUT: Workout = {
  name: '4 x 4 min VO2',
  unit: 'ftp',
  steps: [
    { seconds: 600, from: 0.5, to: 0.7 },
    { seconds: 60, from: 1 },
    { seconds: 60, from: 0.5 },
    ...Array.from({ length: 4 }, () => [
      { seconds: 240, from: 1.08 },
      { seconds: 180, from: 0.55 },
    ]).flat(),
    { seconds: 600, from: 0.6, to: 0.45 },
  ],
};

// ---------- Written version, block by block ----------

/** One line of the written workout: a single step, or a set repeated `reps` times. */
export interface Block {
  start: number; // seconds from the start of the workout
  reps: number;
  steps: Step[]; // one rep
  repSeconds: number;
}

const sameStep = (a: Step, b: Step) =>
  a.seconds === b.seconds && a.from === b.from && (a.to ?? a.from) === (b.to ?? b.from) && !a.free === !b.free;

/** Longest repeated run of steps starting at `i`. */
function bestRun(steps: Step[], i: number): { len: number; reps: number } {
  let best = { len: 1, reps: 1 };
  for (let len = 1; len <= 4; len++) {
    let reps = 1;
    while (i + (reps + 1) * len <= steps.length && steps.slice(i, i + len).every((st, j) => sameStep(st, steps[i + reps * len + j]))) reps++;
    if (reps > 1 && reps * len > best.reps * best.len) best = { len, reps };
  }
  return best;
}

// A set reads best starting with its hardest step: "2min at 80% / 1min at 50%".
const startsHard = (steps: Step[], i: number, len: number) =>
  steps.slice(i, i + len).every((st) => st.from <= steps[i].from);

/** Groups repeated runs of steps, e.g. 5x 2min hard / 1min easy. */
export function blocks(w: Workout): Block[] {
  const out: Block[] = [];
  const steps = w.steps;
  let i = 0;
  let start = 0;
  while (i < steps.length) {
    let run = bestRun(steps, i);
    if (run.reps > 1 && !startsHard(steps, i, run.len)) {
      // Same set shifted by a step may read better; if so, this step stands alone.
      const next = bestRun(steps, i + 1);
      if (next.reps > 1 && next.len === run.len && next.reps * next.len >= run.reps * run.len && startsHard(steps, i + 1, next.len)) {
        run = { len: 1, reps: 1 };
      }
    }
    const rep = steps.slice(i, i + run.len);
    const repSeconds = rep.reduce((a, st) => a + st.seconds, 0);
    out.push({ start, reps: run.reps, steps: rep, repSeconds });
    start += repSeconds * run.reps;
    i += run.len * run.reps;
  }
  return out;
}

export function formatStepDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (!m) return `${s}s`;
  return s ? `${m}min${String(s).padStart(2, '0')}` : `${m}min`;
}

function formatTarget(w: Workout, v: number): string {
  return w.unit === 'ftp' ? `${Math.round(v * 100)}%` : `${Math.round(v)} W`;
}

/** "40→65%" or "120→180 W". */
function formatRange(w: Workout, a: number, b: number): string {
  return w.unit === 'ftp' ? `${Math.round(a * 100)}→${Math.round(b * 100)}%` : `${Math.round(a)}→${Math.round(b)} W`;
}

/** A step's colour: its zone, or a fade from start zone to end zone for a ramp. */
export function stepColor(w: Workout, s: Step, settings: Settings): string {
  if (s.free) return '#8a8f98';
  const [a, b] = stepWatts(w, s, settings.ftp);
  const ca = powerZone(a, settings).color;
  const cb = powerZone(b, settings).color;
  return ca === cb ? ca : `linear-gradient(90deg, ${ca}, ${cb})`;
}

/** The intensity pill of a block: its target, or the first (hardest) step of a set. */
function blockPill(w: Workout, b: Block, settings: Settings): HTMLElement {
  return stepPill(w, b.steps[0], settings);
}

/** A step's target as a coloured pill: "108%", "50→70%" or "free". */
export function stepPill(w: Workout, s: Step, settings: Settings): HTMLElement {
  const pill = document.createElement('span');
  pill.className = 'pill';
  pill.style.background = stepColor(w, s, settings);
  const to = s.to ?? s.from;
  pill.textContent = s.free ? 'free' : to === s.from ? formatTarget(w, s.from) : formatRange(w, s.from, to);
  return pill;
}

function describeStep(w: Workout, s: Step): string {
  const d = formatStepDuration(s.seconds);
  if (s.free) return `${d} free ride`;
  const to = s.to ?? s.from;
  return to === s.from ? `${d} at ${formatTarget(w, s.from)}` : `${d} ${formatRange(w, s.from, to)}`;
}

export function describeBlock(w: Workout, b: Block): string {
  const text = b.steps.map((s) => describeStep(w, s)).join(' / ');
  return b.reps > 1 ? `${b.reps}x ${text}` : text;
}

/** The written workout as a list, with what's done dimmed and the current block highlighted. */
export function renderBlockList(w: Workout, elapsed: number, settings: Settings): HTMLOListElement {
  const list = document.createElement('ol');
  list.className = 'blocks';
  for (const b of blocks(w)) {
    // Bits left by Next or Back are on the chart; the written plan stays clean.
    if (b.steps.every((st) => st.part)) continue;
    const end = b.start + b.repSeconds * b.reps;
    const li = document.createElement('li');
    const text = document.createElement('span');
    text.className = 'block-text';
    text.textContent = describeBlock(w, b);
    li.append(blockPill(w, b, settings), text);
    if (elapsed >= end) li.className = 'done';
    else if (elapsed >= b.start) {
      li.className = 'current';
      const info = document.createElement('span');
      info.className = 'block-left';
      const rep = Math.floor((elapsed - b.start) / b.repSeconds) + 1;
      const left = end - elapsed;
      const m = Math.floor(left / 60);
      info.textContent = `${b.reps > 1 ? `${rep}/${b.reps} · ` : ''}${m}:${String(left % 60).padStart(2, '0')} left`;
      li.append(info);
    }
    list.append(li);
  }
  return list;
}

/** Where the ride is inside the current block: its steps, the rep and the step under way. */
export interface BlockPosition {
  block: Block;
  rep: number; // 1-based
  stepIndex: number; // index in w.steps of the step under way
  firstIndex: number; // index in w.steps of the block's first step
  stepStart: number; // seconds from the workout start
}

export function blockPosition(w: Workout, t: number): BlockPosition | null {
  let index = 0;
  for (const b of blocks(w)) {
    const n = b.steps.length * b.reps;
    const end = b.start + b.repSeconds * b.reps;
    if (t < end) {
      const at = stepAt(w, t);
      if (!at) return null;
      return { block: b, rep: Math.floor((t - b.start) / b.repSeconds) + 1, stepIndex: at.index, firstIndex: index, stepStart: at.start };
    }
    index += n;
  }
  return null;
}
