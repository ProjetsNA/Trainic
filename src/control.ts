// Trainer control over FTMS: ERG (target power) and, outside ERG, a resistance
// feel set as a virtual slope. One write at a time; only the latest wish is sent.

const FTMS = 0x1826;
const CONTROL_POINT = 0x2ad9;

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
