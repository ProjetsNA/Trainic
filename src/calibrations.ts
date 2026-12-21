// Every spin-down calibration, kept in this browser so History can list them and flag odd ones.
// FTMS only says whether a spin-down worked, so Trainic times the coast itself: on the same
// trainer, a spin-down much shorter or longer than usual points to a bad calibration.

export interface Calibration {
  at: number; // when it ended (ms)
  ok: boolean;
  trainer: string | null;
  fromKmh: number | null; // speed when the coast began
  spinS: number | null; // coast to done, seconds
  raw?: string | null; // anything the trainer sent beyond the FTMS spin-down fields (hex)
}

const KEY = 'trainic.calibrations';

export function listCalibrations(): Calibration[] {
  let list: Calibration[] = [];
  try {
    list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
  } catch { /* start afresh */ }
  // One done before this list existed: keep its date.
  const old = localStorage.getItem('trainic.calibratedAt');
  if (!list.length && old && old !== 'self') list = [{ at: Number(old), ok: true, trainer: null, fromKmh: null, spinS: null }];
  return list.sort((a, b) => b.at - a.at);
}

export function addCalibration(c: Calibration): void {
  localStorage.setItem(KEY, JSON.stringify([c, ...listCalibrations()]));
}

export function deleteCalibration(at: number): void {
  const left = listCalibrations().filter((c) => c.at !== at);
  localStorage.setItem(KEY, JSON.stringify(left));
  // The pre-ride notice follows the newest successful one left.
  const last = left.find((c) => c.ok);
  if (localStorage.getItem('trainic.calibratedAt') !== 'self') {
    if (last) localStorage.setItem('trainic.calibratedAt', String(last.at));
    else localStorage.removeItem('trainic.calibratedAt');
  }
}

/** The usual spin-down time: median of the last 10 that worked, once there are 3. */
export function usualSpin(list: Calibration[]): number | null {
  const s = list.filter((c) => c.ok && c.spinS !== null).slice(0, 10).map((c) => c.spinS as number).sort((a, b) => a - b);
  if (s.length < 3) return null;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

/** More than 10% away from the usual time: worth a second look. */
export function isUnusual(c: Calibration, usual: number | null): boolean {
  return usual !== null && c.ok && c.spinS !== null && Math.abs(c.spinS - usual) > usual * 0.1;
}
