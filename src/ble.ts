// Bluetooth sensors: a smart trainer (FTMS, or Cycling Power as a fallback)
// and a heart rate strap. Devices are remembered and reconnect on their own.

import { attachControl, detachControl } from './control';
import { setReading } from './live';

const FTMS = 0x1826;
const INDOOR_BIKE_DATA = 0x2ad2;
const CYCLING_POWER = 0x1818;
const CP_MEASUREMENT = 0x2a63;
const HEART_RATE = 0x180d;
const HR_MEASUREMENT = 0x2a37;

export type Kind = 'trainer' | 'hr';
export type Status = 'off' | 'connecting' | 'on';

interface Slot {
  device: BluetoothDevice | null;
  status: Status;
  name: string;
}

const slots: Record<Kind, Slot> = {
  trainer: { device: null, status: 'off', name: '' },
  hr: { device: null, status: 'off', name: '' },
};

const statusListeners = new Set<() => void>();
const notifyStatus = () => statusListeners.forEach((fn) => fn());

export function onStatus(fn: () => void): () => void {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}

export const status = (kind: Kind): Status => slots[kind].status;
export const deviceName = (kind: Kind): string => slots[kind].name;

export const bluetoothAvailable = (): boolean => 'bluetooth' in navigator && window.isSecureContext;

const storageKey = (kind: Kind) => `trainic.device.${kind}`;

const nameKey = (kind: Kind) => `trainic.deviceName.${kind}`;

/** The device paired last time for this slot, by name (shown on the connect chip). */
export const rememberedName = (kind: Kind): string | null => localStorage.getItem(nameKey(kind));

/**
 * Ask the user to pick a device. Must run from a click. When a device was paired
 * before, the picker lists only that one (unless `any`), so it is one tap to confirm.
 */
export async function pair(kind: Kind, any = false): Promise<void> {
  const services = kind === 'trainer' ? [FTMS, CYCLING_POWER] : [HEART_RATE];
  const remembered = any ? null : rememberedName(kind);
  const options: RequestDeviceOptions = remembered
    ? { filters: [{ name: remembered }], optionalServices: services }
    : { filters: services.map((s) => ({ services: [s] })), optionalServices: services };
  const device = await navigator.bluetooth.requestDevice(options);
  localStorage.setItem(storageKey(kind), device.id);
  if (device.name) localStorage.setItem(nameKey(kind), device.name);
  await attach(kind, device);
}

/** Chrome lets a page reach devices it was given before without the picker (getDevices). */
export const canAutoReconnect = (): boolean => bluetoothAvailable() && typeof navigator.bluetooth.getDevices === 'function';

/**
 * Reconnect devices paired before, with no click, where Chrome allows it. Safe to call
 * on load. Keeps trying while the page is open, so a trainer or strap that wakes up later
 * (you start pedalling, you put the strap on) still connects by itself.
 */
export async function reconnectRemembered(): Promise<void> {
  if (!canAutoReconnect()) return;
  let known: BluetoothDevice[];
  try {
    known = await navigator.bluetooth.getDevices();
  } catch {
    return;
  }
  for (const kind of ['trainer', 'hr'] as Kind[]) {
    const id = localStorage.getItem(storageKey(kind));
    const device = known.find((d) => d.id === id);
    if (device) void keepTrying(kind, device);
  }
}

async function keepTrying(kind: Kind, device: BluetoothDevice): Promise<void> {
  // Every 5 s for the first 10 minutes, then every minute for as long as the page is open,
  // so Trainic opened long before the ride still finds the trainer and strap when they wake.
  const fastUntil = Date.now() + 10 * 60 * 1000;
  for (;;) {
    const slot = slots[kind];
    if (slot.status !== 'off' || (slot.device && slot.device !== device)) return;
    await seen(device, 8000);
    try {
      await attach(kind, device);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, Date.now() < fastUntil ? 5000 : 60_000));
    }
  }
}

/** Wait until the device is heard advertising (where Chrome supports it), at most `ms`. */
async function seen(device: BluetoothDevice, ms: number): Promise<void> {
  const watch = (device as BluetoothDevice & { watchAdvertisements?: () => Promise<void> }).watchAdvertisements;
  if (typeof watch !== 'function') return;
  await new Promise<void>((done) => {
    const finish = () => {
      clearTimeout(timer);
      device.removeEventListener('advertisementreceived', finish);
      done();
    };
    const timer = setTimeout(finish, ms);
    device.addEventListener('advertisementreceived', finish);
    watch.call(device).catch(finish);
  });
}

async function attach(kind: Kind, device: BluetoothDevice): Promise<void> {
  const slot = slots[kind];
  if (slot.device && slot.device !== device) slot.device.gatt?.disconnect();
  const fresh = slot.device !== device;
  slot.device = device;
  slot.name = device.name ?? (kind === 'trainer' ? 'Trainer' : 'Heart rate');
  if (fresh) device.addEventListener('gattserverdisconnected', () => onDisconnect(kind, device));
  await connect(kind, device);
}

async function connect(kind: Kind, device: BluetoothDevice): Promise<void> {
  const slot = slots[kind];
  slot.status = 'connecting';
  notifyStatus();
  try {
    const server = await withTimeout(device.gatt!.connect(), 15000);
    if (kind === 'trainer') await subscribeTrainer(server);
    else await subscribe(server, HEART_RATE, HR_MEASUREMENT, parseHeartRate);
    slot.status = 'on';
  } catch (err) {
    slot.status = 'off';
    notifyStatus();
    throw err;
  }
  notifyStatus();
}

// Keep trying when a device drops mid-ride: quickly at first, then every 30 s,
// until it is back or another device is picked.
async function onDisconnect(kind: Kind, device: BluetoothDevice): Promise<void> {
  const slot = slots[kind];
  if (slot.device !== device) return;
  if (kind === 'trainer') detachControl();
  slot.status = 'off';
  notifyStatus();
  const waits = [1, 2, 4, 8, 15];
  for (let i = 0; ; i++) {
    await new Promise((r) => setTimeout(r, (waits[i] ?? 30) * 1000));
    if (slot.device !== device || (slot.status as Status) === 'on') return;
    try {
      await connect(kind, device);
      return;
    } catch {
      /* try again */
    }
  }
}

async function subscribeTrainer(server: BluetoothRemoteGATTServer): Promise<void> {
  try {
    await subscribe(server, FTMS, INDOOR_BIKE_DATA, parseIndoorBikeData);
    // Not awaited: control keeps retrying in the background while the trainer is connected.
    void attachControl(server);
  } catch {
    await subscribe(server, CYCLING_POWER, CP_MEASUREMENT, parseCyclingPower);
  }
}

async function subscribe(
  server: BluetoothRemoteGATTServer,
  service: number,
  characteristic: number,
  parse: (v: DataView) => void,
): Promise<void> {
  const svc = await server.getPrimaryService(service);
  const ch = await svc.getCharacteristic(characteristic);
  ch.addEventListener('characteristicvaluechanged', () => {
    if (ch.value) parse(ch.value);
  });
  await ch.startNotifications();
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);
}

// FTMS Indoor Bike Data (GATT spec 4.9). Fields appear in flag order.
export function parseIndoorBikeData(v: DataView): void {
  const flags = v.getUint16(0, true);
  let o = 2;
  if (!(flags & 0x0001)) {
    setReading('speed', v.getUint16(o, true) / 100); // km/h
    o += 2;
  }
  if (flags & 0x0002) o += 2; // average speed
  if (flags & 0x0004) {
    setReading('cadence', v.getUint16(o, true) / 2);
    o += 2;
  }
  if (flags & 0x0008) o += 2; // average cadence
  if (flags & 0x0010) o += 3; // total distance
  if (flags & 0x0020) o += 2; // resistance level
  if (flags & 0x0040) {
    setReading('power', Math.max(0, v.getInt16(o, true)));
    o += 2;
  }
  if (flags & 0x0080) o += 2; // average power
  if (flags & 0x0100) o += 5; // expended energy
  if (flags & 0x0200) {
    // Heart rate relayed by the trainer, used when no strap is paired directly.
    const hr = v.getUint8(o);
    if (hr > 0 && slots.hr.status !== 'on') setReading('hr', hr);
    o += 1;
  }
}

// Cycling Power Measurement: power, plus cadence from crank revolutions.
let lastCrank: { revs: number; time: number; at: number } | null = null;

export function parseCyclingPower(v: DataView): void {
  const flags = v.getUint16(0, true);
  setReading('power', Math.max(0, v.getInt16(2, true)));
  let o = 4;
  if (flags & 0x0001) o += 1; // pedal power balance
  if (flags & 0x0004) o += 2; // accumulated torque
  if (flags & 0x0010) o += 6; // wheel revolutions
  if (flags & 0x0020) {
    const revs = v.getUint16(o, true);
    const time = v.getUint16(o + 2, true); // 1/1024 s
    const now = performance.now();
    if (lastCrank) {
      const dRevs = (revs - lastCrank.revs + 0x10000) % 0x10000;
      const dTime = ((time - lastCrank.time + 0x10000) % 0x10000) / 1024;
      if (dRevs > 0 && dTime > 0) setReading('cadence', Math.round((dRevs / dTime) * 60));
      else if (now - lastCrank.at > 2500) setReading('cadence', 0);
    }
    if (!lastCrank || revs !== lastCrank.revs) lastCrank = { revs, time, at: now };
  }
}

export function parseHeartRate(v: DataView): void {
  const flags = v.getUint8(0);
  setReading('hr', flags & 0x01 ? v.getUint16(1, true) : v.getUint8(1));
}
