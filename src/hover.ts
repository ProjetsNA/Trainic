// Hovering the ride chart: the block under the mouse, highlighted, with a card.
// A planned block shows its target; a done one shows target vs what you rode,
// as bars with a white tick at the target (design B).

import { chartWindow, wholeWindow } from './chart';
import type { Sample } from './recorder';
import { powerZone, type Settings } from './settings';
import { formatDuration } from './stats';
import { blockPosition, stepPill, stepWatts, totalSeconds, type Workout } from './workout';


// Same 40-200 scale as the ride chart, for both bpm and rpm.
const HR_RANGE: [number, number] = [40, 200];
const rpmFrac = (v: number) => (v - HR_RANGE[0]) / (HR_RANGE[1] - HR_RANGE[0]);

export interface HoverState {
  samples: Sample[];
  workout: Workout | null;
  laps: number[];
  settings: Settings;
  /** Past ride: the chart shows the whole ride, and a ride with no plan or laps reads bar by bar. */
  whole?: boolean;
}

let live: (() => void) | null = null;

/** Hover cards on a ride chart; returns a function that redraws the card. */
export function attachChartHover(container: HTMLElement, getState: () => HoverState | null): () => void {
  let mouseX: number | null = null;
  const div = (cls: string) => {
    const el = document.createElement('div');
    el.className = cls;
    el.hidden = true;
    container.append(el);
    return el;
  };
  const band = div('hover-band');
  const cursor = div('hover-cursor');
  const tip = div('hover-tip');
  const hide = () => { band.hidden = cursor.hidden = tip.hidden = true; };

  const refresh = (): void => {
    if (mouseX === null) return;
    const s = getState();
    const svg = container.querySelector('svg');
    if (!s || !svg) return hide();
    const rect = svg.getBoundingClientRect();
    const box = container.getBoundingClientRect();
    const frac = (mouseX - rect.left) / rect.width;
    if (frac < 0 || frac > 1) return hide();
    const [start, end] = s.whole ? wholeWindow(s.samples.length, s.workout) : chartWindow(s.samples.length, s.workout);
    const t = start + frac * (end - start);
    const seg = segmentAt(s, t, (end - start) / 100);
    if (!seg) return hide();

    const px = (sec: number) => rect.left - box.left + ((Math.max(start, Math.min(end, sec)) - start) / (end - start)) * rect.width;
    const top = rect.top - box.top;
    Object.assign(band.style, { left: `${px(seg.from)}px`, width: `${px(seg.to) - px(seg.from)}px`, top: `${top}px`, height: `${rect.height}px` });
    Object.assign(cursor.style, { left: `${px(t)}px`, top: `${top}px`, height: `${rect.height}px` });
    tip.replaceChildren(...seg.render());
    band.hidden = cursor.hidden = tip.hidden = false;

    // Right of the mouse, or left of it near the right edge; at the top of the chart.
    const w = tip.offsetWidth;
    let left = px(t) + 14;
    if (left + w > rect.right - box.left) left = px(t) - 14 - w;
    tip.style.left = `${Math.max(0, left)}px`;
    tip.style.top = `${top + 8}px`;
  };
  container.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    mouseX = e.clientX;
    refresh();
  });
  container.addEventListener('pointerleave', () => {
    mouseX = null;
    hide();
  });
  return refresh;
}

/** The live ride chart's hover. */
export function attachLiveChartHover(container: HTMLElement, getState: () => HoverState | null): void {
  live = attachChartHover(container, getState);
}

/** Redraws the live card for the last mouse position; called again as the ride goes on. */
export function refreshChartHover(): void {
  live?.();
}

interface Segment {
  from: number;
  to: number;
  render: () => Node[];
}

function segmentAt(s: HoverState, t: number, barSeconds: number): Segment | null {
  const done = s.samples.length;
  const w = s.workout;
  if (w && t < totalSeconds(w)) {
    const pos = blockPosition(w, t);
    if (!pos) return null;
    const step = w.steps[pos.stepIndex];
    const from = pos.stepStart;
    const to = from + step.seconds;
    const [a, b] = stepWatts(w, step, s.settings.ftp);
    const target = step.free ? null : (a + b) / 2;
    const title = pos.block.reps > 1 ? `Rep ${pos.rep}/${pos.block.reps}` : '';
    return {
      from,
      to,
      render: () => {
        const head = header(stepPill(w, step, s.settings), title, formatDuration(step.seconds),
          from >= done ? (s.whole ? 'skipped' : `in ${formatDuration(from - done)}`) : to > done && !s.whole ? 'now' : '');
        const watts = step.free ? 'all out' : a === b ? `${Math.round(a)} W` : `${Math.round(a)}→${Math.round(b)} W`;
        const pct = step.free ? '' : a === b ? ` · ${Math.round((a / s.settings.ftp) * 100)}%` : '';
        const cad = step.cadence ? (step.cadence[0] === step.cadence[1] ? `${step.cadence[0]}` : `${step.cadence[0]}–${step.cadence[1]}`) : '';
        const out: Node[] = [head];
        if (from >= done) {
          out.push(row('Power', `<b>${watts}</b>${pct}`));
          if (target) out.push(bar(target / (s.settings.ftp * 1.5), null, zoneColor(s, target), true));
          if (cad) out.push(row('Cadence', `${cad} rpm`));
        } else {
          const st = stats(s.samples.slice(from, Math.min(to, done)));
          out.push(...actual(s, st, target, watts, step.cadence ?? null));
        }
        for (const n of step.notes ?? []) out.push(note(n.text));
        return out;
      },
    };
  }
  // Free ride, or after the plan: laps (or the whole free part) as segments.
  if (t >= done) return null;
  const planEnd = w ? totalSeconds(w) : 0;
  const cuts = [planEnd, ...s.laps.filter((l) => l > planEnd), done];
  for (let i = 0; i < cuts.length - 1; i++) {
    const from = cuts[i];
    const to = cuts[i + 1];
    if (t < from || t >= to) continue;
    // A past ride with no plan and no laps (rides saved before plans were kept): bar by bar.
    if (s.whole && cuts.length === 2) {
      const step = Math.max(10, Math.round(barSeconds));
      const a = Math.floor(t / step) * step;
      const b = Math.min(done, a + step);
      return {
        from: a,
        to: b,
        render: () => [header(null, `${formatDuration(a)}–${formatDuration(b)}`, '', ''), ...actual(s, stats(s.samples.slice(a, b)), null, '', null)],
      };
    }
    const label = cuts.length > 2 ? `Lap ${i + 1}` : 'Free ride';
    return {
      from,
      to,
      render: () => [header(null, label, formatDuration(to - from), to === done && !s.whole ? 'now' : ''), ...actual(s, stats(s.samples.slice(from, to)), null, '', null)],
    };
  }
  return null;
}

interface Stats { power: number | null; hr: number | null; hrMax: number | null; rpm: number | null }

function stats(samples: Sample[]): Stats {
  const vals = (k: 'power' | 'hr' | 'cadence', positive = false) =>
    samples.map((x) => x[k]).filter((v): v is number => v !== null && (!positive || v > 0));
  const avg = (v: number[]) => (v.length ? Math.round(v.reduce((a, x) => a + x, 0) / v.length) : null);
  const hr = vals('hr');
  return { power: avg(vals('power')), hr: avg(hr), hrMax: hr.length ? Math.max(...hr) : null, rpm: avg(vals('cadence', true)) };
}

/** Rows for what you rode: each with a bar, and the target as a white tick. */
function actual(s: HoverState, st: Stats, target: number | null, watts: string, cadence: [number, number] | null): Node[] {
  const out: Node[] = [];
  if (st.power !== null) {
    const top = target ? target / 0.88 : s.settings.ftp * 1.5;
    out.push(row('Power', target ? `<b>${st.power}</b> / ${watts}` : `<b>${st.power}</b> W`));
    out.push(bar(st.power / top, target ? 0.88 : null, zoneColor(s, st.power)));
  }
  if (st.hr !== null) {
    out.push(row('Heart rate', `<b>${st.hr}</b> bpm · max ${st.hrMax}`));
    out.push(bar((st.hr - HR_RANGE[0]) / (HR_RANGE[1] - HR_RANGE[0]), null, 'var(--hr, #f87171)'));
  }
  if (st.rpm !== null) {
    const cad = cadence ? (cadence[0] === cadence[1] ? `${cadence[0]}` : `${cadence[0]}–${cadence[1]}`) : '';
    out.push(row('Cadence', cad ? `<b>${st.rpm}</b> / ${cad} rpm` : `<b>${st.rpm}</b> rpm`));
    const b = bar(rpmFrac(st.rpm), null, '#cbd5e1');
    if (cadence) for (const c of new Set(cadence)) b.append(tick(rpmFrac(c)));
    out.push(b);
  }
  return out;
}

const zoneColor = (s: HoverState, watts: number): string => powerZone(watts, s.settings).color;

function header(pill: HTMLElement | null, title: string, duration: string, when: string): HTMLElement {
  const el = document.createElement('div');
  el.className = 'hd';
  if (pill) el.append(pill);
  const t = document.createElement('span');
  t.innerHTML = `${title ? `${title} ` : ''}<span class="mu">${[duration, when].filter(Boolean).join(' · ')}</span>`;
  el.append(t);
  return el;
}

function row(label: string, html: string): HTMLElement {
  const el = document.createElement('div');
  el.className = 'hrow';
  el.innerHTML = `<span>${label}</span><span>${html}</span>`;
  return el;
}

function bar(frac: number, targetAt: number | null, color: string, planned = false): HTMLElement {
  const el = document.createElement('div');
  el.className = 'hbar';
  const fill = document.createElement('i');
  fill.style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`;
  fill.style.background = color;
  if (planned) fill.style.opacity = '0.4';
  el.append(fill);
  if (targetAt !== null) el.append(tick(targetAt));
  return el;
}

function tick(frac: number): HTMLElement {
  const b = document.createElement('b');
  b.style.left = `${Math.max(0, Math.min(1, frac)) * 100}%`;
  return b;
}

function note(text: string): HTMLElement {
  const el = document.createElement('div');
  el.className = 'hnote';
  el.textContent = `“${text}”`;
  return el;
}
