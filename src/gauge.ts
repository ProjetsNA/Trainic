// The big power gauge: a 270° arc with the zone bands on the outside and a
// fill that follows your power, in the colour of your current zone.

import { POWER_ZONES, powerZone, type Settings } from './settings';

const NS = 'http://www.w3.org/2000/svg';
const START = 135; // degrees, measured clockwise from 3 o'clock
const SWEEP = 270;
const MAX_FTP = 1.75; // the gauge tops out at 175% of FTP
const C = 100; // centre

function polar(r: number, deg: number): [number, number] {
  const rad = (deg * Math.PI) / 180;
  return [C + r * Math.cos(rad), C + r * Math.sin(rad)];
}

function arc(r: number, from: number, to: number): string {
  const [x1, y1] = polar(r, START + from * SWEEP);
  const [x2, y2] = polar(r, START + to * SWEEP);
  const large = (to - from) * SWEEP > 180 ? 1 : 0;
  return `M ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2}`;
}

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

export interface Gauge {
  root: SVGSVGElement;
  update(power: number | null, settings: Settings): void;
}

export function createGauge(): Gauge {
  const root = el('svg', { viewBox: '0 0 200 175', class: 'gauge' });
  const bands = el('g', {});
  const track = el('path', { d: arc(78, 0, 1), class: 'gauge-track' });
  const fill = el('path', { d: '', class: 'gauge-fill' });
  const value = el('text', { x: C, y: 108, class: 'gauge-value', 'text-anchor': 'middle' });
  const unit = el('text', { x: C, y: 124, class: 'gauge-unit', 'text-anchor': 'middle' });
  const label = el('text', { x: C, y: 146, class: 'gauge-zone', 'text-anchor': 'middle' });
  root.append(bands, track, fill, value, unit, label);
  unit.textContent = 'watts';

  let bandsFtp = 0;
  function drawBands(ftp: number) {
    bands.replaceChildren();
    POWER_ZONES.forEach((z, i) => {
      const from = Math.min(z.min / MAX_FTP, 1);
      const next = POWER_ZONES[i + 1];
      const to = next ? Math.min(next.min / MAX_FTP, 1) : 1;
      if (to > from) bands.append(el('path', { d: arc(93, from + 0.003, to - 0.003), stroke: z.color, class: 'gauge-band' }));
    });
    bandsFtp = ftp;
  }

  return {
    root,
    update(power, settings) {
      if (bandsFtp !== settings.ftp) drawBands(settings.ftp);
      if (power === null) {
        value.textContent = '--';
        label.textContent = '';
        fill.setAttribute('d', '');
        return;
      }
      const zone = powerZone(power, settings);
      const frac = Math.max(0, Math.min(power / (settings.ftp * MAX_FTP), 1));
      fill.setAttribute('d', frac > 0.002 ? arc(78, 0, frac) : '');
      fill.setAttribute('stroke', zone.color);
      value.textContent = String(Math.round(power));
      label.textContent = `Z${zone.n} ${zone.name}`;
      label.setAttribute('fill', zone.color);
    },
  };
}
