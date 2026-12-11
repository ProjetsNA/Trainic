// The latest value from each sensor, with the time it arrived.
// Sensors write here; the recorder and the screens read from here.

export type Metric = 'power' | 'cadence' | 'speed' | 'hr';

interface Reading {
  value: number;
  at: number; // performance.now() when received
}

const STALE_MS = 3000;
const KEEP_MS = 10000;

const history = new Map<Metric, Reading[]>();

export function setReading(metric: Metric, value: number): void {
  const now = performance.now();
  const list = history.get(metric) ?? [];
  list.push({ value, at: now });
  while (list.length && now - list[0].at > KEEP_MS) list.shift();
  history.set(metric, list);
}

/** The current value, or null when the sensor has gone quiet. */
export function getReading(metric: Metric): number | null {
  const list = history.get(metric);
  const last = list?.[list.length - 1];
  // Hidden tab (another tab or app in front): Chrome may deliver sensor updates late
  // and in bursts, so a quiet sensor there isn't taken as a stop until 10 s.
  const staleAfter = typeof document !== 'undefined' && document.visibilityState === 'hidden' ? KEEP_MS : STALE_MS;
  if (!last || performance.now() - last.at > staleAfter) return null;
  return last.value;
}

/** Average of the readings over the last `ms`, or null when there are none. */
export function getAverage(metric: Metric, ms: number): number | null {
  if (getReading(metric) === null) return null;
  const now = performance.now();
  const recent = (history.get(metric) ?? []).filter((r) => now - r.at <= ms);
  if (!recent.length) return null;
  return recent.reduce((a, r) => a + r.value, 0) / recent.length;
}
