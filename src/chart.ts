// The ride chart: power so far (10 s smoothed, coloured by zone) with heart
// rate as a line on top. With a workout loaded, the whole plan is drawn behind
// it, so you see what is done and what is left.

import type { Sample } from './recorder';
import { powerZone, type Settings } from './settings';
import { totalSeconds, type Workout } from './workout';

const NS = 'http://www.w3.org/2000/svg';
const W = 1000;
const H = 140;
const SMOOTH_S = 10;
const MIN_SPAN_S = 600; // a free ride starts on a 10 min axis that grows with it

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

export function renderChart(samples: Sample[], settings: Settings, workout: Workout | null = null): SVGSVGElement {
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', class: 'ride-chart' });
  const span = Math.max(workout ? totalSeconds(workout) : MIN_SPAN_S, samples.length, 1);
  const x = (t: number) => (t / span) * W;

  const power = samples.map((s) => s.power ?? 0);
  const smooth = power.map((_, i) => {
    const from = Math.max(0, i - SMOOTH_S + 1);
    let sum = 0;
    for (let j = from; j <= i; j++) sum += power[j];
    return sum / (i - from + 1);
  });
  const planMax = workout ? Math.max(...workout.steps.map((s) => Math.max(s.from, s.to ?? s.from))) * settings.ftp : 0;
  const maxPower = Math.max(settings.ftp * 1.3, planMax * 1.1, ...smooth);
  const y = (p: number) => H - (p / maxPower) * (H - 4);

  // The plan, faint, behind everything.
  if (workout) {
    let t = 0;
    for (const s of workout.steps) {
      const a = s.from * settings.ftp;
      const b = (s.to ?? s.from) * settings.ftp;
      svg.append(svgEl('polygon', {
        points: `${x(t)},${H} ${x(t)},${y(a)} ${x(t + s.seconds)},${y(b)} ${x(t + s.seconds)},${H}`,
        fill: powerZone((a + b) / 2, settings).color,
        class: 'plan-step',
      }));
      t += s.seconds;
    }
  }

  // What you rode: one bar per horizontal slice, in its zone colour.
  const step = Math.max(1, Math.ceil(samples.length / (W / 2)));
  for (let i = 0; i < samples.length; i += step) {
    svg.append(svgEl('rect', {
      x: x(i), y: y(smooth[i]), width: x(step) + 0.6, height: H - y(smooth[i]),
      fill: powerZone(smooth[i], settings).color, class: 'done-bar',
    }));
  }

  svg.append(svgEl('line', { x1: 0, x2: W, y1: y(settings.ftp), y2: y(settings.ftp), class: 'ftp-line' }));

  const hrs = samples.map((s) => s.hr).filter((v): v is number => v !== null);
  if (hrs.length > 1) {
    const lo = Math.min(...hrs) - 5;
    const hi = Math.max(...hrs) + 5;
    const yH = (h: number) => H - ((h - lo) / (hi - lo)) * (H - 8) - 4;
    const pts: string[] = [];
    for (let i = 0; i < samples.length; i += step) {
      const h = samples[i].hr;
      if (h !== null) pts.push(`${x(i).toFixed(1)},${yH(h).toFixed(1)}`);
    }
    svg.append(svgEl('polyline', { points: pts.join(' '), class: 'hr-line' }));
  }

  // Where you are now in the workout.
  if (workout) svg.append(svgEl('line', { x1: x(samples.length), x2: x(samples.length), y1: 0, y2: H, class: 'now-line' }));
  return svg;
}
