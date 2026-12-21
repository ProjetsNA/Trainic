// Phone as a second screen. The Mac page and the phone meet through PeerJS's
// public broker (only to find each other); the numbers then go straight from
// one to the other over WebRTC. The phone displays, and a tap on it pauses the ride.

import { keepScreenAwake } from './awake';
import { mountScreen } from './screen';
import { beep, primeAudio } from './beep';
import Peer, { type DataConnection, type PeerOptions } from 'peerjs';

export interface ScreenState {
  power: number | null;
  hr: number | null;
  cadence: number | null;
  time: string;
  zoneColor: string | null;
  paused: boolean;
  powerSub: string; // avg / NP / max
  hrSub: string; // avg / max
  cadSub: string; // avg / max
  cal: { big: string; main: string; sub: string } | null; // the calibration screen, when it's up
  line: string; // workout name, time left, target
  block: string; // current block and its time left
  progress: BlockProgress | null; // where you are in the current block
  next: NextStep | null; // the step coming after this one (workouts only)
  ftp: number; // for the power gauge's zones
  range: [number, number] | null; // target range on the power gauge
}

/** The next step, for the phone: its pill (target, zone colour), length, watts and when it starts. */
export interface NextStep {
  pill: string;
  color: string;
  length: string;
  watts: string;
  in: string;
}

/** Rep, target and countdown, plus one segment per step of the block (fill 0-1). */
export interface BlockProgress {
  rep: string; // HTML, e.g. "Rep <b>2/3</b>", empty for a single block
  target: string; // HTML: current target in W and % (with where a ramp ends)
  left: string; // countdown of the step under way
  avg: string; // average power of the step under way so far (bare), or empty
  avgs: string[]; // per segment: average power ridden in that interval (bare), or empty
  note: string; // coach note for this moment, or empty
  segs: { flex: number; color: string; fill: number }[];
}

let pauseFn: () => void = () => undefined;
/** What a tap on the phone does (pause / lift the pause). */
export function onPhonePause(fn: () => void): void {
  pauseFn = fn;
}

// ---------- Mac side ----------

const ID_KEY = 'trainic.screenId';
const ON_KEY = 'trainic.screenOn';
let peer: Peer | null = null;
const conns = new Set<DataConnection>();
let last: ScreenState | null = null;
let statusFn: (text: string) => void = () => undefined;

// For local testing only: localStorage 'trainic.broker' = 'localhost:9000' uses your own PeerJS server.
function brokerOptions(): PeerOptions {
  const b = localStorage.getItem('trainic.broker');
  if (!b) return {};
  const [host, port] = b.split(':');
  return { host, port: Number(port), path: '/', secure: false };
}

const randomId = () => `trainic-${crypto.randomUUID().slice(0, 12)}`;

function report(): void {
  statusFn(!peer?.open ? 'Getting ready…' : conns.size ? `Phone connected${conns.size > 1 ? ` (${conns.size})` : ''} ✓` : 'Waiting for the phone…');
}

/** Starts sharing (once) and gives the link the phone opens. */
export function startSharing(onStatus: (text: string) => void): Promise<string> {
  statusFn = onStatus;
  localStorage.setItem(ON_KEY, '1');
  const link = (id: string) => `${location.origin}${location.pathname}?screen=${id}`;
  if (peer?.open) {
    report();
    return Promise.resolve(link(peer.id));
  }
  return new Promise((resolve, reject) => {
    const id = localStorage.getItem(ID_KEY) ?? randomId();
    localStorage.setItem(ID_KEY, id);
    const open = (wanted: string) => {
      peer = new Peer(wanted, brokerOptions());
      peer.on('open', (got) => {
        report();
        resolve(link(got));
      });
      peer.on('connection', (c) => {
        c.on('open', () => {
          conns.add(c);
          if (last) c.send(last);
          report();
        });
        c.on('data', (msg) => {
          if ((msg as { cmd?: string })?.cmd === 'pause') pauseFn();
        });
        c.on('close', () => {
          conns.delete(c);
          report();
        });
      });
      peer.on('disconnected', () => peer?.reconnect());
      peer.on('error', (err) => {
        // The saved id is held by another Trainic tab: use a fresh one.
        if (err.type === 'unavailable-id') {
          peer?.destroy();
          const fresh = randomId();
          localStorage.setItem(ID_KEY, fresh);
          open(fresh);
        } else if (!peer?.open) reject(err);
      });
    };
    open(id);
  });
}

/** Shared before? Then the phone can find this page again after a reload. */
export const sharingWasOn = (): boolean => localStorage.getItem(ON_KEY) === '1';

/** Beeps on the phone too (a small one 3 s before a block change, one on the change). */
export function sendBeep(kind: 'soon' | 'now'): void {
  for (const c of conns) if (c.open) c.send({ cmd: 'beep', kind });
}

export function sendScreen(s: ScreenState): void {
  last = s;
  for (const c of conns) if (c.open) c.send(s);
}

// ---------- Phone side ----------

export function runPhoneScreen(id: string, root: HTMLElement): void {
  const update = mountScreen(root, true);
  const q = (sel: string) => root.querySelector<HTMLElement>(sel)!;
  q('[data-status]').textContent = 'Looking for Trainic on your Mac…';

  // Keep the phone awake for as long as this page is open. If the phone refuses
  // until it is touched, say so: a tap anywhere fixes it.
  keepScreenAwake((on) => (q('[data-awake]').hidden = on));
  // Phones only play sound after a tap: any tap turns the beeps on.
  root.addEventListener('click', primeAudio);

  const me = new Peer(brokerOptions());
  let live: DataConnection | null = null;
  let gotData = false;
  // Tap anywhere: pause, or lift the pause (the clock restarts on the next pedal stroke).
  // Full screen: where the browser allows it (Android), the first tap goes full screen
  // (that tap doesn't pause). iPhone Safari doesn't let a page go full screen: there,
  // opening it from the home screen drops Safari's bars, so say how once.
  const canFull = document.fullscreenEnabled && !!document.documentElement.requestFullscreen;
  const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  q('[data-full]').hidden = canFull || standalone || !/iPhone|iPod/.test(navigator.userAgent);
  root.addEventListener('click', () => {
    if (canFull && !document.fullscreenElement) {
      document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => undefined);
      return;
    }
    // A tap made only to keep the screen on doesn't pause.
    if (!q('[data-awake]').hidden) return;
    if (live?.open) live.send({ cmd: 'pause' });
  });
  const connect = () => {
    const c = me.connect(id, { reliable: true });
    c.on('open', () => {
      live = c;
      // The Mac sends numbers once a ride is under way.
      q('[data-status]').textContent = gotData ? '' : 'Connected. Tap once for the beeps, then start a ride on your Mac.';
    });
    c.on('data', (raw) => {
      const msg = raw as { cmd?: string; kind?: 'soon' | 'now' };
      if (msg?.cmd === 'beep' && msg.kind) return beep(msg.kind);
      if (!gotData) q('[data-status]').textContent = '';
      q('[data-full]').hidden = true;
      gotData = true;
      update(raw as ScreenState);
    });
    c.on('close', () => {
      q('[data-status]').textContent = 'Connection lost. Reconnecting…';
      setTimeout(connect, 3000);
    });
  };
  me.on('open', connect);
  me.on('error', (err) => {
    // The Mac page isn't there (yet): keep trying.
    if (err.type === 'peer-unavailable') {
      q('[data-status]').textContent = 'Open Trainic on your Mac. Retrying…';
      setTimeout(connect, 4000);
    }
  });
  me.on('disconnected', () => me.reconnect());
}
