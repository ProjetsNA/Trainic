// The only two settings: FTP and max heart rate. Zones come from them.

export interface Settings {
  ftp: number;
  maxHr: number;
}

const KEY = 'trainic.settings';
const DEFAULTS: Settings = { ftp: 250, maxHr: 185 };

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
export const hrZone = (bpm: number, s: Settings): Zone => zoneFor(HR_ZONES, bpm / s.maxHr);
