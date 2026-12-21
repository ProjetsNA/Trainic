// Trainer control over FTMS: ERG (target power) and, outside ERG, a resistance
// feel set as a virtual slope. One write at a time; only the latest wish is sent.

const FTMS = 0x1826;
const CONTROL_POINT = 0x2ad9;
const MACHINE_STATUS = 0x2ada;
const FEATURE = 0x2acc;
const RESISTANCE_RANGE = 0x2ad6;

type Wish =
  | { kind: 'power'; watts: number }
  | { kind: 'grade'; percent: number }
  | { kind: 'level'; level: number }; // 0-100 setting, sent as a target resistance level

// What the trainer says it can do. Resistance outside ERG uses a target resistance
// level when supported (a direct brake setting, felt at any speed); otherwise a virtual slope.
let levelSupported = false;
let levelRange: [number, number] = [0, 100]; // in the trainer's own units (0.1 steps)
/** Last answer from the trainer to a resistance or ERG command, for Settings. */
export let lastAnswer: { op: string; ok: boolean; code: number } | null = null;

let cp: BluetoothRemoteGATTCharacteristic | null = null;
let simulated = false;
let pending: Wish | null = null;
let sent: Wish | null = null;
let writing = false;
const listeners = new Set<(w: Wish | null) => void>();
const answerListeners = new Set<() => void>();
export const onAnswer = (fn: () => void): void => void answerListeners.add(fn);
/** How resistance is sent: a brake level, or a virtual slope. For Settings. */
export const resistanceMode = (): 'level' | 'slope' | 'none' => (cp ? (levelSupported ? 'level' : 'slope') : 'none');

/** For ?sim: no real trainer, but the simulator listens to the wishes. */
export function onWish(fn: (w: Wish | null) => void): void {
  listeners.add(fn);
}

export function useSimulatedTrainer(): void {
  simulated = true;
}

export const canControl = (): boolean => simulated || (cp !== null && granted);

// Bumped on each new connection or disconnect, so an older retry loop stops.
let attachGen = 0;
const controlListeners = new Set<() => void>();
/** Told when Trainic gains or loses control of the trainer (for the trainer chip). */
export const onControlChange = (fn: () => void): void => void controlListeners.add(fn);
const setCp = (ch: BluetoothRemoteGATTCharacteristic | null): void => {
  if (cp === ch) return;
  cp = ch;
  granted = true;
  controlListeners.forEach((fn) => fn());
};

/**
 * Called once the trainer is connected. Takes control; harmless if the trainer refuses.
 * A refusal or a Bluetooth hiccup is retried every few seconds for as long as the trainer
 * stays connected (another app holding the trainer, a busy connection right after pairing).
 */
export async function attachControl(server: BluetoothRemoteGATTServer): Promise<void> {
  const gen = ++attachGen;
  for (let i = 0; gen === attachGen && server.connected; i++) {
    if (await tryAttach(server)) return;
    if (i === 0 && !(await hasFtms(server))) return; // Cycling Power-only trainer: recording works, no control
    await new Promise((r) => setTimeout(r, i < 12 ? 5000 : 15000));
  }
}

async function hasFtms(server: BluetoothRemoteGATTServer): Promise<boolean> {
  try {
    await (await server.getPrimaryService(FTMS)).getCharacteristic(CONTROL_POINT);
    return true;
  } catch {
    return false;
  }
}

const listening = new WeakSet<BluetoothRemoteGATTCharacteristic>();
async function tryAttach(server: BluetoothRemoteGATTServer): Promise<boolean> {
  try {
    const svc = await server.getPrimaryService(FTMS);
    const ch = await svc.getCharacteristic(CONTROL_POINT);
    if (!listening.has(ch)) {
      ch.addEventListener('characteristicvaluechanged', () => ch.value && onControlAnswer(ch.value));
      listening.add(ch);
    }
    await ch.startNotifications(); // FTMS answers every command on this characteristic
    try {
      const st = await svc.getCharacteristic(MACHINE_STATUS);
      if (!listening.has(st)) {
        st.addEventListener('characteristicvaluechanged', () => st.value && onMachineStatus(st.value));
        listening.add(st);
      }
      await st.startNotifications();
    } catch {
      /* optional: calibration then relies on the control point answers only */
    }
    await readCapabilities(svc);
    await ch.writeValueWithResponse(new Uint8Array([0x00])); // request control
    await ch.writeValueWithResponse(new Uint8Array([0x07])); // start or resume
    setCp(ch);
    sent = null; // after a reconnect, send the current wish again
    flush();
    return true;
  } catch {
    setCp(null);
    return false;
  }
}

async function readCapabilities(svc: BluetoothRemoteGATTService): Promise<void> {
  try {
    const f = await (await svc.getCharacteristic(FEATURE)).readValue();
    const targets = f.byteLength >= 8 ? f.getUint32(4, true) : 0;
    levelSupported = (targets & (1 << 2)) !== 0; // Resistance Target Setting Supported
  } catch {
    levelSupported = false;
  }
  if (!levelSupported) return;
  try {
    const r = await (await svc.getCharacteristic(RESISTANCE_RANGE)).readValue();
    const min = r.getInt16(0, true);
    const max = r.getInt16(2, true);
    if (max > min) levelRange = [min, max];
  } catch {
    /* keep 0-100 */
  }
}

// The trainer said yes to "request control" (or hasn't said no). False while it refuses.
let granted = true;
let askTimer: ReturnType<typeof setTimeout> | undefined;
function setGranted(g: boolean): void {
  if (granted === g) return;
  granted = g;
  controlListeners.forEach((fn) => fn());
}
function askAgainSoon(): void {
  if (askTimer || !cp) return;
  askTimer = setTimeout(() => {
    askTimer = undefined;
    cp
      ?.writeValueWithResponse(new Uint8Array([0x00]))
      .then(() => {
        sent = null;
        flush();
      })
      .catch(() => askAgainSoon());
  }, 3000);
}

/** Connected trainer that Trainic can't steer (refused or failed). For the trainer chip. */
export const controlMissing = (): boolean => !simulated && (!cp || !granted);

export function detachControl(): void {
  attachGen++;
  setCp(null);
}

const same = (a: Wish | null, b: Wish | null): boolean => {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === 'power') return Math.abs(a.watts - (b as typeof a).watts) < 1;
  if (a.kind === 'level') return Math.abs(a.level - (b as typeof a).level) < 0.5;
  return Math.abs(a.percent - (b as typeof a).percent) < 0.05;
};

export function setTargetPower(watts: number): void {
  want({ kind: 'power', watts: Math.max(0, Math.round(watts)) });
}

/** Resistance feel from the 0-100 setting: 25 is flat road, the trainer's usual feel. */
export function setResistance(level: number): void {
  if (levelSupported) want({ kind: 'level', level: Math.min(100, Math.max(0, level)) });
  else want({ kind: 'grade', percent: resistanceToGrade(level) });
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
  if (w.kind === 'level') {
    // 0 -> the trainer's lightest, 25 -> a quarter of its range, 100 -> its heaviest.
    const [min, max] = levelRange;
    const b = new DataView(new ArrayBuffer(3));
    b.setUint8(0, 0x04); // set target resistance level (sint16, 0.1 steps; some trainers read uint8)
    b.setInt16(1, Math.round(min + ((max - min) * w.level) / 100), true);
    return b.buffer;
  }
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
/** Bytes the trainer sent beyond what FTMS defines for a spin-down, in hex: kept in case it reports a value of its own. */
let calExtra: string[] = [];
export const calibrationExtra = (): string | null => (calExtra.length ? calExtra.join(' | ') : null);
const hex = (v: DataView, from: number) => Array.from(new Uint8Array(v.buffer, v.byteOffset + from, v.byteLength - from), (b) => b.toString(16).padStart(2, '0')).join(' ');

/** When the trainer was last calibrated, for the notice before a ride. 'self' = it calibrates itself. */
export function lastCalibration(): number | 'self' | null {
  const v = localStorage.getItem('trainic.calibratedAt');
  return v === 'self' ? 'self' : v ? Number(v) : null;
}

function calReport(s: CalStep): void {
  if (s.step === 'done') localStorage.setItem('trainic.calibratedAt', String(Date.now()));
  if (s.step === 'unsupported') localStorage.setItem('trainic.calibratedAt', 'self');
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
  calExtra = [];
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
const OPS: Record<number, string> = { 0x00: 'control', 0x04: 'resistance', 0x05: 'erg', 0x07: 'start', 0x11: 'slope' };
function onControlAnswer(v: DataView): void {
  if (v.byteLength >= 3 && v.getUint8(0) === 0x80 && v.getUint8(1) !== 0x13) {
    const op = v.getUint8(1);
    const code = v.getUint8(2);
    lastAnswer = { op: OPS[op] ?? `0x${op.toString(16)}`, ok: code === 0x01, code };
    answerListeners.forEach((fn) => fn());
    // Resistance level refused: switch to the virtual slope and send the wish again.
    if (op === 0x04 && code !== 0x01 && levelSupported) {
      levelSupported = false;
      if (pending?.kind === 'level') pending = { kind: 'grade', percent: resistanceToGrade(pending.level) };
      sent = null;
      flush();
    }
    if (op === 0x00) setGranted(code === 0x01);
    // Control refused or lost (another app holds it, or the trainer reset): ask again,
    // a few seconds apart so a trainer that keeps saying no isn't flooded.
    else if (code === 0x05) setGranted(false);
    if (!granted) askAgainSoon();
    return;
  }
  if (!calibrating || v.byteLength < 3 || v.getUint8(0) !== 0x80 || v.getUint8(1) !== 0x13) return;
  if (v.byteLength > 7) calExtra.push(`cp: ${hex(v, 7)}`);
  const result = v.getUint8(2);
  if (result === 0x02) return calReport({ step: 'unsupported' });
  if (result !== 0x01) return calReport({ step: 'failed' });
  if (v.byteLength >= 7) calReport({ step: 'speedup', low: v.getUint16(3, true) / 100, high: v.getUint16(5, true) / 100 });
}

// Fitness Machine Status 0x14: spin down status (1 requested, 2 success, 3 error, 4 stop pedaling).
function onMachineStatus(v: DataView): void {
  if (!calibrating || v.byteLength < 2 || v.getUint8(0) !== 0x14) return;
  if (v.byteLength > 2) calExtra.push(`status: ${hex(v, 2)}`);
  const status = v.getUint8(1);
  if (status === 0x02) calReport({ step: 'done' });
  else if (status === 0x03) calReport({ step: 'failed' });
  else if (status === 0x04) calReport({ step: 'coast' });
}
