// The ride chart: power (coloured by zone), heart rate and cadence on fixed
// scales. Heart rate and cadence share one 40-200 scale, so the HR line sits
// above the cadence line instead of crossing it. The top stretches past 200
// when the data goes higher; values under 40 (coasting) sit on the bottom.
// The time axis never moves while you ride: it shows the first 3 hours,
// and once you pass the end it shifts by 30 min, leaving 30 min of room.
// With a workout loaded, the plan is drawn behind it: the whole plan when it
// lasts 3 h or less; a longer one shows 3 h at a time, shifting by 30 min, and
// stops at its last 3 h.

import type { Sample } from './recorder';
import { powerZone, type Settings } from './settings';
import { stepWatts, totalSeconds, type Workout } from './workout';

const NS = 'http://www.w3.org/2000/svg';
const W = 1000;
const H = 140;
const BARS = 500; // bars across the chart
const WINDOW_S = 3 * 3600;
const SHIFT_S = 1800;
const POWER_TOP = 1.75; // of FTP
const HR_RPM_LOW = 40; // one scale for bpm and rpm
const HR_RPM_TOP = 200; // raised when the data goes higher

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

/** The time window [start, end] in seconds for a ride `t` seconds long. */
export function chartWindow(t: number, workout: Workout | null): [number, number] {
  if (workout) {
    const total = totalSeconds(workout);
    if (t <= total && total <= WINDOW_S) return [0, total];
    if (t <= total) {
      const start = Math.min(shiftedStart(t), total - WINDOW_S);
      return [start, start + WINDOW_S];
    }
  }
  // Free ride, or riding on past the plan: the view grows by 30 min each time the ride
  // reaches its end (0:30, then 1:00 at 30:01, 1:30 at 1:00:01…), up to 3 h; then the
  // 3 h view shifts on by 30 min.
  if (t <= WINDOW_S) return [0, Math.max(1, Math.ceil(t / SHIFT_S)) * SHIFT_S];
  const start = shiftedStart(t);
  return [start, start + WINDOW_S];
}

// 0 for the first window, then moved on by 30 min each time the ride passes the end.
function shiftedStart(t: number): number {
  return t <= WINDOW_S ? 0 : Math.ceil((t - WINDOW_S) / SHIFT_S) * SHIFT_S;
}

/** A past ride's window: all of it (and all of the plan, if it was cut short). */
export function wholeWindow(t: number, workout: Workout | null): [number, number] {
  return [0, Math.max(t, workout ? totalSeconds(workout) : 0, 1)];
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export interface ChartOpts { bars?: number; smooth?: number }

/** Power smoothing by how much time the chart shows: longer views, calmer line. */
export const SMOOTHING: [number, number][] = [
  [30 * 60, 3], // up to 30 min: 3 s
  [60 * 60, 5], // up to 1 h: 5 s
  [120 * 60, 8], // up to 2 h: 8 s
  [Infinity, 10], // longer: 10 s
];
export const smoothingFor = (span: number): number => SMOOTHING.find(([upTo]) => span <= upTo)![1];

/** Rolling mean over the last `n` seconds (power only; gaps count as 0). */
function smoothed(samples: Sample[], n: number): number[] {
  const out: number[] = new Array(samples.length);
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i].power ?? 0;
    if (i >= n) sum -= samples[i - n].power ?? 0;
    out[i] = sum / Math.min(i + 1, n);
  }
  return out;
}

export function renderChart(samples: Sample[], settings: Settings, workout: Workout | null = null, whole = false, opts: ChartOpts = {}): SVGSVGElement {
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', class: 'ride-chart' });
  const [start, end] = whole ? wholeWindow(samples.length, workout) : chartWindow(samples.length, workout);
  const span = end - start;
  const x = (t: number) => ((t - start) / span) * W;
  const scale = (v: number, [lo, hi]: number[]) => H - clamp((v - lo) / (hi - lo), 0, 1) * (H - 2);
  const yP = (p: number) => scale(p, [0, settings.ftp * POWER_TOP]);

  // The plan, faint, behind everything.
  if (workout) {
    let t = 0;
    for (const s of workout.steps) {
      const [a, b] = stepWatts(workout, s, settings.ftp);
      if (t + s.seconds > start && t < end) {
        svg.append(svgEl('polygon', {
          points: `${x(t)},${H} ${x(t)},${yP(a)} ${x(t + s.seconds)},${yP(b)} ${x(t + s.seconds)},${H}`,
          fill: powerZone((a + b) / 2, settings).color,
          class: 'plan-step',
        }));
      }
      t += s.seconds;
    }
  }

  // Fixed-size buckets aligned to the window, so a recorded bar never changes.
  // Power gets one bar per screen pixel (opts.bars), smoothed by how long the
  // view is. HR and cadence stay at BARS so their lines stay calm.
  const bars = opts.bars ?? BARS;
  const sm = smoothed(samples, opts.smooth ?? smoothingFor(span));
  const avgOf = (slice: Sample[], key: 'power' | 'hr' | 'cadence') => {
    const vals = slice.map((s) => s[key]).filter((v): v is number => v !== null);
    return vals.length ? vals.reduce((a, v) => a + v, 0) / vals.length : null;
  };
  const each = (n: number, fn: (from: number, to: number) => void) => {
    const bucket = span / n;
    for (let b = 0; b < n; b++) {
      const from = Math.floor(start + b * bucket);
      const to = Math.min(Math.floor(start + (b + 1) * bucket), samples.length);
      if (from >= samples.length) break;
      if (to > from) fn(from, to);
    }
  };
  // Bars of the same zone colour go into one path, so thousands of bars stay cheap.
  const paths = new Map<string, string[]>();
  each(bars, (from, to) => {
    const part = sm.slice(from, to);
    const p = part.reduce((a, v) => a + v, 0) / part.length;
    const color = powerZone(p, settings).color;
    const w = x(to) - x(from) + 0.3;
    if (!paths.has(color)) paths.set(color, []);
    paths.get(color)!.push(`M${x(from).toFixed(2)} ${H}V${yP(p).toFixed(1)}h${w.toFixed(2)}V${H}z`);
  });
  for (const [fill, d] of paths) svg.append(svgEl('path', { d: d.join(''), fill, class: 'done-bar' }));
  const hrPts: [string, number][] = [];
  const rpmPts: [string, number][] = [];
  each(BARS, (from, to) => {
    const slice = samples.slice(from, to);
    const mid = ((x(from) + x(to)) / 2).toFixed(1);
    const hr = avgOf(slice, 'hr');
    if (hr !== null) hrPts.push([mid, hr]);
    const rpm = avgOf(slice, 'cadence');
    if (rpm !== null) rpmPts.push([mid, rpm]);
  });
  const peak = Math.max(HR_RPM_TOP, ...hrPts.map((p) => p[1]), ...rpmPts.map((p) => p[1]));
  const range = [HR_RPM_LOW, Math.ceil(peak / 10) * 10];
  const line = (pts: [string, number][]) => pts.map(([m, v]) => `${m},${scale(v, range).toFixed(1)}`).join(' ');
  if (rpmPts.length > 1) svg.append(svgEl('polyline', { points: line(rpmPts), class: 'rpm-line' }));
  if (hrPts.length > 1) svg.append(svgEl('polyline', { points: line(hrPts), class: 'hr-line' }));

  if (workout && !whole) svg.append(svgEl('line', { x1: x(samples.length), x2: x(samples.length), y1: 0, y2: H, class: 'now-line' }));
  return svg;
}

// ---------- Critical power curve (menu) ----------

/** Durations the curve is measured at, in seconds. */
export const CURVE_DURATIONS = [
  1, 2, 3, 5, 7, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 300, 420, 600, 900, 1200, 1500, 1800,
  2400, 3000, 3600, 4500, 5400, 7200, 9000, 10800, 14400,
];

export type Curve = Record<number, number>; // seconds -> best average watts

export function powerCurve(samples: Sample[]): Curve {
  const power = samples.map((s) => s.power ?? 0);
  const curve: Curve = {};
  for (const d of CURVE_DURATIONS) {
    if (d > power.length) break;
    let sum = 0;
    let best = 0;
    for (let i = 0; i < power.length; i++) {
      sum += power[i];
      if (i >= d) sum -= power[i - d];
      if (i >= d - 1 && sum > best) best = sum;
    }
    curve[d] = best / d;
  }
  return curve;
}

/** Short axis label: 5s, 1m, 20m, 1h. */
function tickLabel(sec: number): string {
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${sec / 60}m`;
  return `${sec / 3600}h`;
}

export function formatCurveTime(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

const TICKS = [1, 5, 15, 30, 60, 300, 600, 1200, 1800, 3600, 7200, 10800, 14400];

/** This ride's curve over your all-time PR (purple) and last 365 days (teal), log time axis, hover for values. */
/** Durations where this ride beat the all-time PR (pr) or the last 365 days (year), with the gain in W. */
export function curveRecords(ride: Curve, before: { best: Curve | null; year: Curve | null }) {
  const pr = new Map<number, number>();
  const year = new Map<number, number>();
  // No history yet (first ride): everything would be a record, so mark nothing.
  if (!before.best || !Object.keys(before.best).length) return { pr, year };
  for (const d of CURVE_DURATIONS) {
    const r = ride[d];
    if (r === undefined) continue;
    const b = before.best[d];
    const y = before.year?.[d];
    if (b !== undefined && Math.round(r) > Math.round(b)) pr.set(d, r - b);
    else if (y !== undefined && Math.round(r) > Math.round(y)) year.set(d, r - y);
  }
  return { pr, year };
}

export function renderPowerCurve(
  ride: Curve,
  best: Curve | null,
  year: Curve | null = null,
  records: ReturnType<typeof curveRecords> | null = null,
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'cp';
  const CW = 1000;
  const CH = 260;
  const PAD_B = 24;
  const durations = CURVE_DURATIONS.filter((d) => ride[d] !== undefined || best?.[d] !== undefined);
  if (!durations.length) {
    wrap.textContent = 'The power curve appears after a few seconds of riding.';
    return wrap;
  }
  const maxT = Math.max(3600, durations[durations.length - 1]);
  const lx = (t: number) => (Math.log(t) / Math.log(maxT)) * CW;
  const top = Math.max(...Object.values(ride), ...Object.values(best ?? {}));
  const step = top > 600 ? 200 : top > 250 ? 100 : 50;
  const maxW = Math.ceil((top * 1.1) / step) * step;
  const y = (w: number) => (CH - PAD_B) - (w / maxW) * (CH - PAD_B - 8);

  const svg = svgEl('svg', { viewBox: `0 0 ${CW} ${CH}`, class: 'cp-svg' });
  for (let w = step; w < maxW; w += step) {
    svg.append(svgEl('line', { x1: 0, x2: CW, y1: y(w), y2: y(w), class: 'cp-grid' }));
    const label = svgEl('text', { x: CW - 4, y: y(w) - 4, class: 'cp-tick', 'text-anchor': 'end' });
    label.textContent = `${w} W`;
    svg.append(label);
  }
  for (const t of TICKS.filter((t) => t <= maxT)) {
    svg.append(svgEl('line', { x1: lx(t), x2: lx(t), y1: 0, y2: CH - PAD_B, class: 'cp-grid' }));
    const label = svgEl('text', { x: lx(t), y: CH - 6, class: 'cp-tick', 'text-anchor': t === 1 ? 'start' : lx(t) > CW - 20 ? 'end' : 'middle' });
    label.textContent = tickLabel(t);
    svg.append(label);
  }
  const line = (c: Curve, cls: string) => {
    const pts = CURVE_DURATIONS.filter((d) => c[d] !== undefined).map((d) => `${lx(d).toFixed(1)},${y(c[d]).toFixed(1)}`);
    if (pts.length > 1) svg.append(svgEl('polyline', { points: pts.join(' '), class: cls }));
  };
  if (best) line(best, 'cp-best');
  if (year) line(year, 'cp-year');
  line(ride, 'cp-ride');
  // New records: a purple dot for an all-time PR, a teal one for a 365-day best.
  for (const [map, cls] of [[records?.pr, 'cp-dot-pr'], [records?.year, 'cp-dot-year']] as const) {
    for (const d of map?.keys() ?? []) svg.append(svgEl('circle', { cx: lx(d), cy: y(ride[d]), r: 7, class: cls }));
  }

  const cursor = svgEl('line', { x1: 0, x2: 0, y1: 0, y2: CH - PAD_B, class: 'cp-cursor' });
  svg.append(cursor);
  const tip = document.createElement('div');
  tip.className = 'cp-tip';

  // Show the values at a duration: the longest one this ride has, by default.
  const show = (d: number) => {
    cursor.setAttribute('x1', String(lx(d)));
    cursor.setAttribute('x2', String(lx(d)));
    const r = ride[d];
    const b = best?.[d];
    tip.innerHTML = '';
    const head = document.createElement('b');
    head.textContent = formatCurveTime(d);
    tip.append(head);
    const gainPr = records?.pr.get(d);
    const gainYear = records?.year.get(d);
    if (gainPr !== undefined) tip.append(Object.assign(document.createElement('span'), { className: 'cp-tip-new', textContent: `🏆 New PR +${Math.round(gainPr)} W` }));
    else if (gainYear !== undefined) tip.append(Object.assign(document.createElement('span'), { className: 'cp-tip-new', textContent: `⭐ Best in 365 days +${Math.round(gainYear)} W` }));
    const yv = year?.[d];
    if (b !== undefined) tip.append(Object.assign(document.createElement('span'), { className: 'cp-tip-best', textContent: `PR ${Math.round(b)} W` }));
    if (yv !== undefined) tip.append(Object.assign(document.createElement('span'), { className: 'cp-tip-year', textContent: `365 days ${Math.round(yv)} W` }));
    if (r !== undefined) tip.append(Object.assign(document.createElement('span'), { className: 'cp-tip-ride', textContent: `this ride ${Math.round(r)} W` }));
    const at = lx(d) / CW;
    tip.style.left = `${at * 100}%`;
    // Near an edge the labels lean inwards instead of spilling out.
    tip.style.transform = at > 0.85 ? 'translateX(calc(-100% - 6px))' : at < 0.15 ? 'translateX(6px)' : '';
    tip.style.alignItems = at > 0.85 ? 'flex-end' : at < 0.15 ? 'flex-start' : '';
  };
  const rideDurations = CURVE_DURATIONS.filter((d) => ride[d] !== undefined);
  show(rideDurations[rideDurations.length - 1] ?? durations[0]);
  svg.addEventListener('pointermove', (e) => {
    const rect = svg.getBoundingClientRect();
    const t = Math.exp(((e.clientX - rect.left) / rect.width) * Math.log(maxT));
    const nearest = durations.reduce((a, d) => (Math.abs(Math.log(d / t)) < Math.abs(Math.log(a / t)) ? d : a));
    show(nearest);
  });

  wrap.append(svg, tip);
  return wrap;
}

// ---------- Workout profile (home card, library) ----------

/** The plan's shape: one bar per step, height by target, coloured by power zone. */
export function renderWorkoutProfile(workout: Workout, settings: Settings): SVGSVGElement {
  const PW = 300;
  const PH = 60;
  const svg = svgEl('svg', { viewBox: `0 0 ${PW} ${PH}`, preserveAspectRatio: 'none', class: 'profile' });
  const total = totalSeconds(workout) || 1;
  const top = Math.max(1.2, ...workout.steps.map((s) => (workout.unit === 'ftp' ? Math.max(s.from, s.to ?? s.from) : Math.max(s.from, s.to ?? s.from) / settings.ftp)));
  const y = (watts: number) => PH - Math.min(1, watts / (settings.ftp * top)) * (PH - 2);
  let t = 0;
  for (const s of workout.steps) {
    const x0 = (t / total) * PW;
    const x1 = ((t + s.seconds) / total) * PW;
    t += s.seconds;
    if (s.free) {
      svg.append(svgEl('rect', { x: x0, y: PH * 0.45, width: x1 - x0, height: PH * 0.55, class: 'profile-free' }));
      continue;
    }
    const [a, b] = stepWatts(workout, s, settings.ftp);
    svg.append(svgEl('polygon', {
      points: `${x0},${PH} ${x0},${y(a)} ${x1},${y(b)} ${x1},${PH}`,
      fill: powerZone((a + b) / 2, settings).color,
    }));
  }
  return svg;
}
