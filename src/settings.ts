// FTP and max heart rate, plus optional heart rate zones copied from Nolio.

export interface Settings {
  ftp: number;
  /** Rider weight in kg, for the virtual speed and distance. */
  weight: number;
  maxHr: number;
  /** Where zones 2 to 5 start, in bpm (as in Nolio). Empty: zones come from max HR. */
  hrZoneStarts: number[];
  /** Trainer resistance outside ERG, 0-100; 25 is the trainer's usual feel. */
  resistance: number;
  /** Show heart rate on a small gauge coloured by HR zone, instead of the plain number. */
  hrGauge: boolean;
  /** Show cadence on a small gauge. It also shows by itself when a workout block prescribes a cadence. */
  rpmGauge: boolean;
  /** Offer a spin-down calibration at 10 min into a ride (stop pedalling to accept). */
  autoCalibrate: boolean;
  /** On the home screen, start the ride as soon as you pedal for 3 s. */
  autoStart: boolean;
  /** Keyboard shortcuts turned off in settings (all on by default). */
  shortcutsOff: ShortcutId[];
}

export type ShortcutId = 'pause' | 'menu' | 'fullscreen' | 'mini' | 'intensity' | 'blocks' | 'lap';

/** The ride screen's keyboard shortcuts, as listed in settings. */
export const SHORTCUTS: { id: ShortcutId; keys: string; what: string }[] = [
  { id: 'pause', keys: 'Space', what: 'Pause' },
  { id: 'menu', keys: 'Esc', what: 'Menu' },
  { id: 'fullscreen', keys: 'F', what: 'Full screen' },
  { id: 'mini', keys: 'M', what: 'Mini window' },
  { id: 'intensity', keys: '↑ ↓', what: 'Intensity ±1% (free ride with ERG: ±5 W)' },
  { id: 'blocks', keys: '← →', what: 'Back / Next block' },
  { id: 'lap', keys: 'L', what: 'Lap (free ride)' },
];

export const shortcutOn = (s: Settings, id: ShortcutId): boolean => !s.shortcutsOff.includes(id);

const KEY = 'trainic.settings';
const DEFAULTS: Settings = { ftp: 200, weight: 75, maxHr: 185, hrZoneStarts: [], resistance: 25, hrGauge: false, rpmGauge: false, autoCalibrate: true, autoStart: true, shortcutsOff: [] };

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    /* ignore and use defaults */
  }
  return { ...DEFAULTS };
}

export function saveSettings(s: Settings): void {
  localStorage.setItem(KEY, JSON.stringify(s));
}

export interface Zone {
  n: number;
  name: string;
  color: string;
  min: number; // fraction of FTP or max HR, inclusive
}

// Coggan power zones, as a fraction of FTP.
export const POWER_ZONES: Zone[] = [
  { n: 1, name: 'Recovery', color: '#8a8f98', min: 0 },
  { n: 2, name: 'Endurance', color: '#3b82f6', min: 0.56 },
  { n: 3, name: 'Tempo', color: '#22c55e', min: 0.76 },
  { n: 4, name: 'Threshold', color: '#eab308', min: 0.91 },
  { n: 5, name: 'VO2 max', color: '#f97316', min: 1.06 },
  { n: 6, name: 'Anaerobic', color: '#ef4444', min: 1.21 },
  { n: 7, name: 'Neuromuscular', color: '#a855f7', min: 1.51 },
];

// Heart rate zones, as a fraction of max HR.
export const HR_ZONES: Zone[] = [
  { n: 1, name: 'Recovery', color: '#8a8f98', min: 0 },
  { n: 2, name: 'Endurance', color: '#3b82f6', min: 0.6 },
  { n: 3, name: 'Tempo', color: '#22c55e', min: 0.7 },
  { n: 4, name: 'Threshold', color: '#eab308', min: 0.8 },
  { n: 5, name: 'Max', color: '#ef4444', min: 0.9 },
];

function zoneFor(zones: Zone[], fraction: number): Zone {
  let z = zones[0];
  for (const candidate of zones) if (fraction >= candidate.min) z = candidate;
  return z;
}

export const powerZone = (watts: number, s: Settings): Zone => zoneFor(POWER_ZONES, watts / s.ftp);
/** Heart rate zones in bpm: the ones from settings when set, otherwise from max HR. */
export function hrZoneStarts(s: Settings): number[] {
  if (s.hrZoneStarts.length === 4) return s.hrZoneStarts;
  return HR_ZONES.slice(1).map((z) => Math.round(z.min * s.maxHr));
}

export function hrZone(bpm: number, s: Settings): Zone {
  const starts = hrZoneStarts(s);
  let z = HR_ZONES[0];
  starts.forEach((start, i) => {
    if (bpm >= start) z = HR_ZONES[i + 1];
  });
  return z;
}

/** Reads "145, 156, 162, 170": four rising numbers, or [] for anything else. */
export function parseZoneStarts(text: string): number[] {
  const nums = text.split(/[^0-9]+/).filter(Boolean).map(Number);
  const rising = nums.every((n, i) => i === 0 || n > nums[i - 1]);
  return nums.length === 4 && rising ? nums : [];
}
