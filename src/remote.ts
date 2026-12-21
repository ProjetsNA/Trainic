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

const FATAL = new Set(['network', 'server-error', 'socket-error', 'socket-closed']);

const randomId = () => `trainic-${crypto.randomUUID().slice(0, 12)}`;

// A phone that reached the broker but whose direct link never opened: WebRTC is blocked
// (an ad blocker or privacy extension on this Mac often does that) or the two can't see
// each other (phone on mobile data or another Wi-Fi). Say so instead of waiting forever.
let stuck = false;

function report(): void {
  if (!peer?.open) return statusFn('Getting ready…');
  if (conns.size) return statusFn(`Phone connected${conns.size > 1 ? ` (${conns.size})` : ''} ✓`);
  statusFn(stuck ? STUCK_MAC : 'Waiting for the phone…');
}

const STUCK_MAC =
  "The phone found this Mac but couldn't link to it. Put the phone on the same Wi-Fi as the Mac, and turn off any ad blocker or privacy extension for Trainic (they block the direct link), then reload this page.";

/** WebRTC switched off in this browser (some ad blockers and privacy extensions do this). */
const webRtcMissing = (): boolean => typeof RTCPeerConnection === 'undefined';

/** Starts sharing (once) and gives the link the phone opens. */
export function startSharing(onStatus: (text: string) => void): Promise<string> {
  statusFn = onStatus;
  localStorage.setItem(ON_KEY, '1');
  const link = (id: string) => `${location.origin}${location.pathname}?screen=${id}`;
  if (peer?.open) {
    report();
    return Promise.resolve(link(peer.id));
  }
  if (webRtcMissing()) {
    return Promise.reject(new Error('this browser has WebRTC turned off. An ad blocker or privacy extension usually does that: allow Trainic in it, then reload'));
  }
  // A link that was lost for good (not just dropped) starts over.
  if (peer?.destroyed) peer = null;
  if (peer) {
    report();
    return new Promise((resolve) => peer!.once('open', (got) => resolve(link(got))));
  }
  return new Promise((resolve, reject) => {
    const id = localStorage.getItem(ID_KEY) ?? randomId();
    localStorage.setItem(ID_KEY, id);
    let taken = 0;
    const open = (wanted: string) => {
      peer = new Peer(wanted, brokerOptions());
      peer.on('open', (got) => {
        report();
        resolve(link(got));
      });
      peer.on('connection', (c) => {
        // The phone asked. If the direct link isn't up in 15 s, it isn't coming.
        const slow = setTimeout(() => {
          if (c.open) return;
          stuck = true;
          report();
          c.close();
        }, 15000);
        c.on('open', () => {
          clearTimeout(slow);
          stuck = false;
          conns.add(c);
          if (last) c.send(last);
          report();
        });
        c.on('data', (msg) => {
          if ((msg as { cmd?: string })?.cmd === 'pause') pauseFn();
        });
        c.on('close', () => {
          clearTimeout(slow);
          conns.delete(c);
          report();
        });
        c.on('error', () => undefined);
      });
      // Lost the broker (Wi-Fi blip, Mac asleep): find it again, so a phone can still come in.
      const me = peer;
      me.on('disconnected', () => {
        setTimeout(() => {
          if (peer === me && me.disconnected && !me.destroyed) me.reconnect();
        }, 2000);
      });
      peer.on('error', (err) => {
        // The saved id is held by another Trainic tab: use a fresh one.
        // Right after a reload the broker can still hold the old page's id for a few
        // seconds, so try it again before giving up on it: a phone already set up keeps
        // using that id.
        if (err.type === 'unavailable-id') {
          peer?.destroy();
          if (++taken <= 3) {
            setTimeout(() => open(wanted), 4000);
            return;
          }
          taken = 0;
          const fresh = randomId();
          localStorage.setItem(ID_KEY, fresh);
          open(fresh);
        } else if (!peer?.open) reject(err);
        else if (FATAL.has(err.type)) {
          // The broker link is gone for good: start a new one on the same id.
          peer?.destroy();
          setTimeout(() => open(localStorage.getItem(ID_KEY) ?? wanted), 3000);
        }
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
  // How long to wait for the direct link to the Mac before trying again.
  const OPEN_WAIT_MS = 12000;
  let tries = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const status = (text: string) => (q('[data-status]').textContent = text);
  const again = (ms: number) => {
    clearTimeout(retry);
    retry = setTimeout(connect, ms);
  };
  const connect = () => {
    clearTimeout(retry);
    if (me.destroyed) return;
    if (me.disconnected) {
      me.reconnect();
      return again(3000);
    }
    tries++;
    const c = me.connect(id, { reliable: true });
    // The broker passed the call on but the direct link never opened: WebRTC blocked on
    // the Mac (ad blocker) or the two can't see each other. Drop it and try again.
    const slow = setTimeout(() => {
      if (c.open) return;
      c.close();
      status(tries >= 2 ? STUCK_PHONE : 'Still looking for your Mac…');
      again(2000);
    }, OPEN_WAIT_MS);
    c.on('open', () => {
      clearTimeout(slow);
      tries = 0;
      live = c;
      // The Mac sends numbers once a ride is under way.
      status(gotData ? '' : 'Connected. Tap once for the beeps, then start a ride on your Mac.');
    });
    c.on('data', (raw) => {
      const msg = raw as { cmd?: string; kind?: 'soon' | 'now' };
      if (msg?.cmd === 'beep' && msg.kind) return beep(msg.kind);
      if (!gotData) status('');
      q('[data-full]').hidden = true;
      gotData = true;
      update(raw as ScreenState);
    });
    c.on('close', () => {
      clearTimeout(slow);
      if (live !== c) return; // a try that never opened: its timer handles it
      live = null;
      status('Connection lost. Reconnecting…');
      again(3000);
    });
    c.on('error', () => undefined);
  };
  me.on('open', connect);
  me.on('error', (err) => {
    // The Mac page isn't there (yet): keep trying.
    if (err.type === 'peer-unavailable') {
      status('Open Trainic on your Mac, then Phone screen. Retrying…');
      again(4000);
    } else if (err.type === 'browser-incompatible') {
      status("This browser can't link to your Mac (WebRTC is off). Open the link in Safari or Chrome.");
    } else {
      // Broker or network trouble (phone between networks, asleep): keep trying.
      status('No internet link. Retrying…');
      again(5000);
    }
  });
  me.on('disconnected', () => again(2000));
  // Back from the lock screen or another app: check right away instead of waiting.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !live?.open) again(500);
  });
}

const STUCK_PHONE =
  "Found your Mac but can't link to it. Put this phone on the same Wi-Fi as the Mac (not mobile data), and turn off any ad blocker on the Mac for Trainic. Still trying…";
