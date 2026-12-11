// The gauges: a 270° arc with the zone bands on the outside and a fill that
// follows the value, in the colour of the current zone. Power is the big one;
// heart rate gets a smaller one when turned on in settings.

import { HR_ZONES, POWER_ZONES, hrZone, hrZoneStarts, powerZone, type Settings, type Zone } from './settings';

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
  update(value: number | null, settings: Settings): void;
}

/** What a gauge shows: where each zone band sits (0-1 along the arc), and where a value falls. */
interface Scale {
  bands(s: Settings): { from: number; to: number; color: string }[];
  frac(v: number, s: Settings): number;
  zone(v: number, s: Settings): Zone;
}

// Power: 0 to 175% of FTP.
const POWER_SCALE: Scale = {
  bands: () =>
    POWER_ZONES.map((z, i) => ({
      from: Math.min(z.min / MAX_FTP, 1),
      to: POWER_ZONES[i + 1] ? Math.min(POWER_ZONES[i + 1].min / MAX_FTP, 1) : 1,
      color: z.color,
    })),
  frac: (w, s) => w / (s.ftp * MAX_FTP),
  zone: powerZone,
};

// Heart rate: from 45% of max HR (resting-ish) up to max HR.
const hrLow = (s: Settings) => Math.round(s.maxHr * 0.45);
const hrFrac = (bpm: number, s: Settings) => (bpm - hrLow(s)) / (s.maxHr - hrLow(s));
const HR_SCALE: Scale = {
  bands: (s) => {
    const starts = [hrLow(s), ...hrZoneStarts(s), s.maxHr];
    return HR_ZONES.map((z, i) => ({ from: hrFrac(starts[i], s), to: hrFrac(starts[i + 1], s), color: z.color }));
  },
  frac: hrFrac,
  zone: hrZone,
};

export const createGauge = (): Gauge => makeGauge(POWER_SCALE, 'gauge');
export const createHrGauge = (): Gauge => makeGauge(HR_SCALE, 'gauge gauge-small');

function makeGauge(scale: Scale, cls: string): Gauge {
  const root = el('svg', { viewBox: '0 0 200 175', class: cls });
  const bands = el('g', {});
  const track = el('path', { d: arc(78, 0, 1), class: 'gauge-track' });
  const fill = el('path', { d: '', class: 'gauge-fill' });
  const value = el('text', { x: C, y: 118, class: 'gauge-value', 'text-anchor': 'middle' });
  root.append(bands, track, fill, value);

  let bandsFor = '';
  function drawBands(s: Settings) {
    bands.replaceChildren();
    for (const b of scale.bands(s)) {
      const from = Math.max(0, Math.min(b.from, 1));
      const to = Math.max(0, Math.min(b.to, 1));
      if (to > from) bands.append(el('path', { d: arc(93, from + 0.003, to - 0.003), stroke: b.color, class: 'gauge-band' }));
    }
    bandsFor = JSON.stringify(s);
  }

  return {
    root,
    update(v, settings) {
      if (bandsFor !== JSON.stringify(settings)) drawBands(settings);
      if (v === null) {
        value.textContent = '--';
        fill.setAttribute('d', '');
        return;
      }
      const frac = Math.max(0, Math.min(scale.frac(v, settings), 1));
      fill.setAttribute('d', frac > 0.002 ? arc(78, 0, frac) : '');
      fill.setAttribute('stroke', scale.zone(v, settings).color);
      value.textContent = String(Math.round(v));
    },
  };
}
