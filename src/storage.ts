import type { Workout } from './workout';

// Finished rides, kept in this browser (IndexedDB) so they can be downloaded
// again or uploaded to Nolio later.

export interface SavedRide {
  id: string; // start time, ISO
  name: string;
  title?: string; // workout name, or Free ride
  fit: Uint8Array;
  seconds: number;
  avgPower: number | null;
  uploaded: boolean;
  debrief?: Debrief;
  plan?: Workout; // the workout as ridden (Next/Back, intensity); none for free rides and older rides
}

/** How the ride felt (0 awful … 100 great), effort 1-10, and a note. All optional. */
export interface Debrief {
  feel: number | null;
  rpe: number | null;
  note: string | null;
}

const DB = 'trainic';
const STORE = 'rides';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveRide(ride: SavedRide): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(ride);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteRide(id: string): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** All saved rides, newest first. */
export async function listRides(): Promise<SavedRide[]> {
  const db = await open();
  const all = await new Promise<SavedRide[]>((resolve, reject) => {
    const req = db.transaction(STORE).objectStore(STORE).getAll();
    req.onsuccess = () => resolve(req.result as SavedRide[]);
    req.onerror = () => reject(req.error);
  });
  return all.sort((a, b) => (a.id < b.id ? 1 : -1));
}

export function downloadFit(ride: Pick<SavedRide, 'name' | 'fit'>): void {
  const blob = new Blob([ride.fit as BlobPart], { type: 'application/octet-stream' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${ride.name}.fit`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// All-time best power curve, merged after every saved ride.
const BEST_KEY = 'trainic.bestCurve';

export function loadBestCurve(): Record<number, number> | null {
  try {
    const raw = localStorage.getItem(BEST_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function mergeCurves(a: Record<number, number> | null, b: Record<number, number>): Record<number, number> {
  const out: Record<number, number> = { ...(a ?? {}) };
  for (const [d, w] of Object.entries(b)) out[Number(d)] = Math.max(out[Number(d)] ?? 0, w);
  return out;
}

export function saveBestCurve(curve: Record<number, number>): void {
  localStorage.setItem(BEST_KEY, JSON.stringify(mergeCurves(loadBestCurve(), curve)));
}

// Last 365 days: each ride's curve with its date (Nolio's come as one per month).
const HISTORY_KEY = 'trainic.curveHistory';
type Dated = { date: string; curve: Record<number, number> };

const yearAgo = () => new Date(Date.now() - 365 * 86400e3).toISOString().slice(0, 10);

function loadHistory(): Dated[] {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]');
  } catch {
    return [];
  }
}

export function addCurveHistory(entries: Dated[]): void {
  const keep = [...loadHistory(), ...entries].filter((e) => e.date >= yearAgo());
  localStorage.setItem(HISTORY_KEY, JSON.stringify(keep));
}

export function loadYearCurve(): Record<number, number> | null {
  const recent = loadHistory().filter((e) => e.date >= yearAgo());
  return recent.length ? recent.reduce<Record<number, number>>((a, e) => mergeCurves(a, e.curve), {}) : null;
}
