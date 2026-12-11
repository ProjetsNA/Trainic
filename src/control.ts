// Trainer control over FTMS: ERG (target power) and, outside ERG, a resistance
// feel set as a virtual slope. One write at a time; only the latest wish is sent.

const FTMS = 0x1826;
const CONTROL_POINT = 0x2ad9;
const MACHINE_STATUS = 0x2ada;

type Wish = { kind: 'power'; watts: number } | { kind: 'grade'; percent: number };

let cp: BluetoothRemoteGATTCharacteristic | null = null;
let simulated = false;
let pending: Wish | null = null;
let sent: Wish | null = null;
let writing = false;
const listeners = new Set<(w: Wish | null) => void>();

/** For ?sim: no real trainer, but the simulator listens to the wishes. */
export function onWish(fn: (w: Wish | null) => void): void {
  listeners.add(fn);
}

export function useSimulatedTrainer(): void {
  simulated = true;
}

export const canControl = (): boolean => simulated || cp !== null;

/** Called once the trainer is connected. Takes control; harmless if the trainer refuses. */
export async function attachControl(server: BluetoothRemoteGATTServer): Promise<void> {
  try {
    const svc = await server.getPrimaryService(FTMS);
    const ch = await svc.getCharacteristic(CONTROL_POINT);
    await ch.startNotifications(); // FTMS answers every command on this characteristic
    ch.addEventListener('characteristicvaluechanged', () => ch.value && onControlAnswer(ch.value));
    try {
      const st = await svc.getCharacteristic(MACHINE_STATUS);
      st.addEventListener('characteristicvaluechanged', () => st.value && onMachineStatus(st.value));
      await st.startNotifications();
    } catch {
      /* optional: calibration then relies on the control point answers only */
    }
    await ch.writeValueWithResponse(new Uint8Array([0x00])); // request control
    await ch.writeValueWithResponse(new Uint8Array([0x07])); // start or resume
    cp = ch;
    sent = null; // after a reconnect, send the current wish again
    flush();
  } catch {
    cp = null; // Cycling Power-only trainers: recording works, no control
  }
}

export function detachControl(): void {
  cp = null;
}

const same = (a: Wish | null, b: Wish | null) =>
  !!a && !!b && a.kind === b.kind && (a.kind === 'power' ? Math.abs(a.watts - (b as typeof a).watts) < 1 : Math.abs(a.percent - (b as typeof a).percent) < 0.05);

export function setTargetPower(watts: number): void {
  want({ kind: 'power', watts: Math.max(0, Math.round(watts)) });
}

/** Resistance feel from the 0-100 setting: 25 is flat road, the trainer's usual feel. */
export function setResistance(level: number): void {
  want({ kind: 'grade', percent: resistanceToGrade(level) });
}

export function resistanceToGrade(level: number): number {
  const l = Math.min(100, Math.max(0, level));
  // 0 -> -3 % (downhill, lighter), 25 -> 0 %, 100 -> +10 % (heavier).
  return l <= 25 ? ((l - 25) / 25) * 3 : ((l - 25) / 75) * 10;
}

function want(w: Wish): void {
  pending = w;
  flush();
}

async function flush(): Promise<void> {
  if (calibrating) return; // no ERG or resistance writes during a spin-down
  if (writing || !pending || same(pending, sent)) return;
  const w = pending;
  if (simulated) {
    sent = w;
    listeners.forEach((fn) => fn(w));
    return;
  }
  if (!cp) return;
  writing = true;
  try {
    await cp.writeValueWithResponse(encode(w));
    sent = w;
  } catch {
    /* the next wish, or the next tick, tries again */
  } finally {
    writing = false;
  }
  if (!same(pending, sent)) flush();
}

function encode(w: Wish): ArrayBuffer {
  const b = new DataView(new ArrayBuffer(w.kind === 'power' ? 3 : 7));
  if (w.kind === 'power') {
    b.setUint8(0, 0x05); // set target power
    b.setInt16(1, w.watts, true);
  } else {
    b.setUint8(0, 0x11); // indoor bike simulation
    b.setInt16(1, 0, true); // wind speed
    b.setInt16(3, Math.round(w.percent * 100), true); // grade, 0.01 %
    b.setUint8(5, 40); // rolling resistance 0.0040
    b.setUint8(6, 51); // wind resistance 0.51 kg/m
  }
  return b.buffer;
}

/** Back to the trainer's own behaviour when the ride ends. */
export function releaseControl(): void {
  pending = null;
  sent = null;
  if (simulated) listeners.forEach((fn) => fn(null));
  else cp?.writeValueWithResponse(new Uint8Array([0x01])).catch(() => undefined); // reset
}

// ---------- Spin-down calibration (FTMS Spin Down Control, op code 0x13) ----------

export type CalStep =
  | { step: 'nocontrol' | 'unsupported' | 'coast' | 'done' | 'failed' }
  | { step: 'speedup'; low: number; high: number }; // target speed window, km/h

let calibrating = false;
let calListener: ((s: CalStep) => void) | null = null;
let calTimer: ReturnType<typeof setTimeout> | undefined;

function calReport(s: CalStep): void {
  calListener?.(s);
  if (s.step === 'done' || s.step === 'failed' || s.step === 'unsupported') endCalibration();
}

function endCalibration(): void {
  clearTimeout(calTimer);
  calibrating = false;
  calListener = null;
  sent = null; // send the current wish again
  flush();
}

/** Starts a spin-down. Steps arrive through onStep: speed up, coast, then done or failed. */
export async function calibrate(onStep: (s: CalStep) => void): Promise<void> {
  if (simulated) {
    onStep({ step: 'speedup', low: 33, high: 36 });
    setTimeout(() => onStep({ step: 'coast' }), 4000);
    setTimeout(() => onStep({ step: 'done' }), 8000);
    return;
  }
  if (!cp) return onStep({ step: 'nocontrol' });
  calibrating = true;
  calListener = onStep;
  calTimer = setTimeout(() => calReport({ step: 'failed' }), 120_000);
  try {
    await cp.writeValueWithResponse(new Uint8Array([0x13, 0x01])); // spin down: start
  } catch {
    calReport({ step: 'failed' });
  }
}

export function cancelCalibration(): void {
  if (!calibrating) return;
  cp?.writeValueWithResponse(new Uint8Array([0x13, 0x02])).catch(() => undefined); // ignore
  endCalibration();
}

// Control point answer: 0x80, op code, result (1 = success), then parameters.
function onControlAnswer(v: DataView): void {
  if (!calibrating || v.byteLength < 3 || v.getUint8(0) !== 0x80 || v.getUint8(1) !== 0x13) return;
  const result = v.getUint8(2);
  if (result === 0x02) return calReport({ step: 'unsupported' });
  if (result !== 0x01) return calReport({ step: 'failed' });
  if (v.byteLength >= 7) calReport({ step: 'speedup', low: v.getUint16(3, true) / 100, high: v.getUint16(5, true) / 100 });
}

// Fitness Machine Status 0x14: spin down status (1 requested, 2 success, 3 error, 4 stop pedaling).
function onMachineStatus(v: DataView): void {
  if (!calibrating || v.byteLength < 2 || v.getUint8(0) !== 0x14) return;
  const status = v.getUint8(1);
  if (status === 0x02) calReport({ step: 'done' });
  else if (status === 0x03) calReport({ step: 'failed' });
  else if (status === 0x04) calReport({ step: 'coast' });
}
