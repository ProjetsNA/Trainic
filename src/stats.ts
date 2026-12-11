import type { Sample } from './recorder';
import { POWER_ZONES, powerZone, type Settings } from './settings';

export interface RideStats {
  seconds: number;
  avgPower: number | null;
  maxPower: number | null;
  np: number | null;
  intensity: number | null;
  tss: number | null;
  kj: number;
  avgHr: number | null;
  maxHr: number | null;
  avgCadence: number | null;
  maxCadence: number | null;
  best: { seconds: number; watts: number | null }[];
  distanceKm: number;
  zoneSeconds: number[]; // per power zone, index 0 = Z1
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const values = (samples: Sample[], key: 'power' | 'hr' | 'cadence') =>
  samples.map((s) => s[key]).filter((v): v is number => v !== null);

/** Normalized power: 30 s rolling average, raised to the 4th, averaged, 4th root. */
export function normalizedPower(power: number[]): number | null {
  if (power.length < 30) return null;
  let sum = 0;
  let window = 0;
  let total = 0;
  let count = 0;
  for (let i = 0; i < power.length; i++) {
    window += power[i];
    if (i >= 30) window -= power[i - 30];
    if (i >= 29) {
      total += (window / 30) ** 4;
      count++;
    }
    sum += power[i];
  }
  return sum > 0 ? (total / count) ** 0.25 : null;
}

export const BEST_DURATIONS = [5, 60, 300, 1200, 3600];

/** Highest average power held for `seconds`, or null when the ride is shorter. */
export function bestAverage(power: number[], seconds: number): number | null {
  if (power.length < seconds) return null;
  let sum = 0;
  let best = 0;
  for (let i = 0; i < power.length; i++) {
    sum += power[i];
    if (i >= seconds) sum -= power[i - seconds];
    if (i >= seconds - 1) best = Math.max(best, sum / seconds);
  }
  return best;
}

export function computeStats(samples: Sample[], settings: Settings): RideStats {
  const power = samples.map((s) => s.power ?? 0);
  const hasPower = samples.some((s) => s.power !== null);
  const hr = values(samples, 'hr');
  const cadence = values(samples, 'cadence').filter((c) => c > 0);
  const np = hasPower ? normalizedPower(power) : null;
  const intensity = np !== null ? np / settings.ftp : null;
  const seconds = samples.length;
  const zoneSeconds = POWER_ZONES.map(() => 0);
  if (hasPower) for (const p of power) zoneSeconds[powerZone(p, settings).n - 1]++;

  return {
    seconds,
    avgPower: hasPower ? avg(power) : null,
    maxPower: hasPower ? Math.max(...power) : null,
    np,
    intensity,
    tss: intensity !== null ? (seconds * intensity * intensity * 100) / 3600 : null,
    kj: power.reduce((a, b) => a + b, 0) / 1000,
    avgHr: avg(hr),
    maxHr: hr.length ? Math.max(...hr) : null,
    avgCadence: avg(cadence),
    maxCadence: cadence.length ? Math.max(...cadence) : null,
    best: BEST_DURATIONS.map((d) => ({ seconds: d, watts: hasPower ? bestAverage(power, d) : null })),
    distanceKm: (samples[samples.length - 1]?.dist ?? 0) / 1000,
    zoneSeconds,
  };
}

export function formatDuration(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = Math.floor(totalSeconds % 60);
  const mm = String(m).padStart(h ? 2 : 1, '0');
  return `${h ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`;
}

/** TSS of a workout done exactly as planned (per-second targets as a fraction of FTP). */
export function plannedTss(series: number[]): number | null {
  const np = normalizedPower(series);
  return np === null ? null : Math.round((series.length * np * np * 100) / 3600);
}
