// The ride so far, for pause mode: power (10 s smoothed, coloured by zone)
// with heart rate as a line on top.

import type { Sample } from './recorder';
import { powerZone, type Settings } from './settings';

const NS = 'http://www.w3.org/2000/svg';
const W = 600;
const H = 140;
const SMOOTH_S = 10;

export function renderChart(samples: Sample[], settings: Settings): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.classList.add('ride-chart');
  if (samples.length < 2) return svg;

  // Smooth, then keep at most one point per horizontal pixel.
  const power = samples.map((s) => s.power ?? 0);
  const smooth = power.map((_, i) => {
    const from = Math.max(0, i - SMOOTH_S + 1);
    let sum = 0;
    for (let j = from; j <= i; j++) sum += power[j];
    return sum / (i - from + 1);
  });
  const step = Math.max(1, Math.ceil(samples.length / W));
  const idx: number[] = [];
  for (let i = 0; i < samples.length; i += step) idx.push(i);

  const maxPower = Math.max(settings.ftp * 1.3, ...smooth);
  const hrs = samples.map((s) => s.hr).filter((v): v is number => v !== null);
  const x = (i: number) => (i / (samples.length - 1)) * W;
  const yP = (p: number) => H - (p / maxPower) * (H - 4);

  // Power as bars, so each slice can carry its zone colour.
  const barW = W / idx.length + 0.5;
  for (const i of idx) {
    const r = document.createElementNS(NS, 'rect');
    const y = yP(smooth[i]);
    r.setAttribute('x', String(x(i)));
    r.setAttribute('y', String(y));
    r.setAttribute('width', String(barW));
    r.setAttribute('height', String(H - y));
    r.setAttribute('fill', powerZone(smooth[i], settings).color);
    r.setAttribute('opacity', '0.85');
    svg.append(r);
  }

  // FTP reference line.
  const ftp = document.createElementNS(NS, 'line');
  ftp.setAttribute('x1', '0');
  ftp.setAttribute('x2', String(W));
  ftp.setAttribute('y1', String(yP(settings.ftp)));
  ftp.setAttribute('y2', String(yP(settings.ftp)));
  ftp.classList.add('ftp-line');
  svg.append(ftp);

  if (hrs.length > 1) {
    const lo = Math.min(...hrs) - 5;
    const hi = Math.max(...hrs) + 5;
    const yH = (h: number) => H - ((h - lo) / (hi - lo)) * (H - 8) - 4;
    const pts = idx.filter((i) => samples[i].hr !== null).map((i) => `${x(i).toFixed(1)},${yH(samples[i].hr!).toFixed(1)}`);
    const line = document.createElementNS(NS, 'polyline');
    line.setAttribute('points', pts.join(' '));
    line.classList.add('hr-line');
    svg.append(line);
  }
  return svg;
}
