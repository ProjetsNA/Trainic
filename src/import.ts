// Reads workout files exported from Nolio (or Zwift, TrainerRoad...) into a Workout.
// .zwo (Zwift XML, % of FTP), .mrc (% of FTP) and .erg (watts).

import type { Step, Workout } from './workout';
import { CURVE_DURATIONS, type Curve } from './chart';

const num = (el: Element, name: string): number | null => {
  const v = el.getAttribute(name) ?? el.getAttribute(name.toLowerCase());
  return v === null || v === '' ? null : Number(v);
};

/** Cadence="90" (or CadenceLow / CadenceHigh) as an rpm range. */
function cadenceOf(el: Element, name: string): [number, number] | undefined {
  const one = num(el, name);
  if (one) return [one, one];
  const lo = num(el, `${name}Low`);
  const hi = num(el, `${name}High`);
  return lo && hi ? [lo, hi] : undefined;
}

/** Keeps `to` only for real ramps. */
const step = (seconds: number, from: number, to = from): Step =>
  to === from ? { seconds, from } : { seconds, from, to };

/** "Longue-avec-effort" -> "Longue avec effort". */
const tidyName = (name: string) => name.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();

export function parseZwo(text: string, fallbackName: string): Workout {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error("This .zwo file can't be read.");
  const body = doc.querySelector('workout');
  if (!body) throw new Error('No workout found in this .zwo file.');
  const steps: Step[] = [];
  for (const el of Array.from(body.children)) {
    const d = num(el, 'Duration') ?? 0;
    const before = steps.length;
    switch (el.tagName) {
      case 'SteadyState': {
        const p = num(el, 'Power');
        const lo = num(el, 'PowerLow');
        const hi = num(el, 'PowerHigh');
        // Some exporters give a range on steady blocks: aim for the middle.
        const st = step(d, p ?? (lo !== null && hi !== null ? (lo + hi) / 2 : lo ?? 0));
        if (p === null && lo !== null && hi !== null && hi > lo) st.range = [lo, hi];
        steps.push(st);
        break;
      }
      case 'Warmup':
      case 'Cooldown':
      case 'Ramp':
        steps.push(step(d, num(el, 'PowerLow') ?? 0, num(el, 'PowerHigh') ?? num(el, 'PowerLow') ?? 0));
        break;
      case 'IntervalsT': {
        const reps = num(el, 'Repeat') ?? 1;
        const on = step(num(el, 'OnDuration') ?? 0, num(el, 'OnPower') ?? num(el, 'PowerOnLow') ?? 0, num(el, 'OnPower') ?? num(el, 'PowerOnHigh') ?? 0);
        const off = step(num(el, 'OffDuration') ?? 0, num(el, 'OffPower') ?? num(el, 'PowerOffLow') ?? 0, num(el, 'OffPower') ?? num(el, 'PowerOffHigh') ?? 0);
        const onCad = cadenceOf(el, 'Cadence');
        const offCad = cadenceOf(el, 'CadenceResting');
        if (onCad) on.cadence = onCad;
        if (offCad) off.cadence = offCad;
        for (let i = 0; i < reps; i++) steps.push({ ...on }, { ...off });
        break;
      }
      case 'FreeRide':
      case 'MaxEffort':
        steps.push({ seconds: d, from: 0, free: true });
        break;
      // textevent and other tags carry no target: ignored.
    }
    const added = steps.slice(before);
    if (!added.length) continue;
    // Cadence on a single block: Cadence="90" or CadenceLow/CadenceHigh.
    if (el.tagName !== 'IntervalsT') {
      const c = cadenceOf(el, 'Cadence');
      if (c) added.forEach((s) => (s.cadence = c));
    }
    // Coach notes: <textevent timeoffset="30" message="..."/> inside the block,
    // placed on the step (or the rep) where they fall.
    for (const t of Array.from(el.getElementsByTagName('textevent')).concat(Array.from(el.getElementsByTagName('TextEvent')))) {
      const text = (t.getAttribute('message') ?? t.getAttribute('Message') ?? '').trim();
      let at = num(t, 'timeoffset') ?? num(t, 'TimeOffset') ?? 0;
      if (!text) continue;
      const target = added.find((s) => (at < s.seconds ? true : ((at -= s.seconds), false))) ?? added[added.length - 1];
      (target.notes ??= []).push({ at: Math.max(0, Math.min(at, target.seconds - 1)), text });
    }
  }
  const usable = steps.filter((s) => s.seconds > 0);
  if (!usable.length) throw new Error('This workout has no steps Trainic can follow.');
  const name = doc.querySelector('workout_file > name')?.textContent || fallbackName;
  return { name: tidyName(name), unit: 'ftp', steps: usable };
}

/** .erg (MINUTES WATTS) and .mrc (MINUTES PERCENT): points joined by straight lines. */
export function parseErgMrc(text: string, fallbackName: string): Workout {
  const header = /\[COURSE HEADER\]([\s\S]*?)\[END COURSE HEADER\]/i.exec(text)?.[1] ?? '';
  const data = /\[COURSE DATA\]([\s\S]*?)\[END COURSE DATA\]/i.exec(text)?.[1];
  if (!data) throw new Error('No [COURSE DATA] found in this file.');
  const percent = /PERCENT/i.test(header) || /MINUTES\s+PERCENT/i.test(text);
  const name = /^\s*(?:FILE NAME|DESCRIPTION)\s*=\s*(.+)$/im.exec(header)?.[1] ?? fallbackName;
  const pts = data
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/).map(Number))
    .filter((p) => p.length >= 2 && p.every((n) => Number.isFinite(n)))
    .map(([min, v]) => ({ t: Math.round(min * 60), v: percent ? v / 100 : v }));
  const steps: Step[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const seconds = pts[i + 1].t - pts[i].t;
    if (seconds > 0) steps.push(step(seconds, pts[i].v, pts[i + 1].v));
  }
  if (!steps.length) throw new Error('This workout has no steps Trainic can follow.');
  return { name: tidyName(name), unit: percent ? 'ftp' : 'watts', steps };
}

function parseWorkoutText(text: string, fileName: string): Workout {
  const base = fileName.replace(/\.[^.]+$/, '') || 'Workout';
  if (/\.zwo$/i.test(fileName) || text.includes('<workout_file')) return parseZwo(text, base);
  if (/\.(erg|mrc)$/i.test(fileName) || /\[COURSE DATA\]/i.test(text)) return parseErgMrc(text, base);
  throw new Error('Trainic reads .zwo, .erg and .mrc workout files.');
}

export async function readWorkoutFile(file: File): Promise<Workout> {
  return parseWorkoutText(await file.text(), file.name);
}

/**
 * A workout handed over in the link: #w=<the .zwo/.mrc/.erg file, base64url>.
 * Claude builds these links from Nolio so one click opens Trainic ready to ride.
 */
export function workoutFromLink(hash: string): Workout | null {
  const w = new URLSearchParams(hash.replace(/^#/, '')).get('w');
  if (!w) return null;
  const b64 = w.replace(/-/g, '+').replace(/_/g, '/');
  const bytes = Uint8Array.from(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));
  return parseWorkoutText(new TextDecoder().decode(bytes), '');
}

/**
 * Power curves handed over in the link, from Nolio's records:
 *   #pb=1:1132,5:1075,60:435,...           all-time best (seconds:watts)
 *   &py=2026-01-28~1:900,...;2026-02-27~... best of each month, dated by its last ride
 */
export function curvesFromLink(hash: string): { best: Curve | null; dated: { date: string; curve: Curve }[] } {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  const best = curveFromPairs(q.get('pb') ?? '');
  const dated = (q.get('py') ?? '')
    .split(';')
    .map((part) => {
      const [date, pairs] = part.split('~');
      const curve = /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') ? curveFromPairs(pairs ?? '') : null;
      return curve && { date, curve };
    })
    .filter((x): x is { date: string; curve: Curve } => !!x);
  return { best, dated };
}

/**
 * seconds:watts pairs read onto the curve's own durations: log-time
 * interpolation between points, and never rising with time.
 */
function curveFromPairs(raw: string): Curve | null {
  const pts = raw
    .split(',')
    .map((p) => p.split(':').map(Number))
    .filter(([s, w]) => s > 0 && w > 0)
    .sort((a, b) => a[0] - b[0]);
  if (pts.length < 2) return null;
  // Best average power can only drop as the duration grows.
  for (let i = pts.length - 2; i >= 0; i--) pts[i][1] = Math.max(pts[i][1], pts[i + 1][1]);
  const curve: Curve = {};
  for (const d of CURVE_DURATIONS) {
    if (d < pts[0][0] || d > pts[pts.length - 1][0]) continue;
    const j = pts.findIndex(([s]) => s >= d);
    const [s1, w1] = pts[j];
    if (s1 === d) curve[d] = w1;
    else {
      const [s0, w0] = pts[j - 1];
      curve[d] = w0 + (w1 - w0) * (Math.log(d / s0) / Math.log(s1 / s0));
    }
  }
  return curve;
}
