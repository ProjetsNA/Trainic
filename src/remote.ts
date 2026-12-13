// Phone as a second screen. The Mac page and the phone meet through PeerJS's
// public broker (only to find each other); the numbers then go straight from
// one to the other over WebRTC. The phone displays, and a tap on it pauses the ride.

import { keepScreenAwake } from './awake';
import { renderProgress } from './progress';
import Peer, { type DataConnection, type PeerOptions } from 'peerjs';

export interface ScreenState {
  power: number | null;
  hr: number | null;
  cadence: number | null;
  time: string;
  zoneColor: string | null;
  paused: boolean;
  line: string; // workout name, time left, target
  block: string; // current block and its time left
  progress: BlockProgress | null; // where you are in the current block
  next: NextStep | null; // the step coming after this one (workouts only)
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

export function sendScreen(s: ScreenState): void {
  last = s;
  for (const c of conns) if (c.open) c.send(s);
}

// ---------- Phone side ----------

export function runPhoneScreen(id: string, root: HTMLElement): void {
  root.innerHTML = `
    <div class="phone">
      <div class="phone-line" data-line></div>
      <div class="phone-block" data-block></div>
      <div class="block-prog phone-prog" data-prog hidden>
        <div class="bp-info"><span data-bp-rep></span><span data-bp-target></span><span class="bp-left" data-bp-left></span></div>
        <div class="bp-segs" data-bp-segs></div>
        <div class="bp-note" data-bp-note hidden></div>
      </div>
      <div class="phone-power" data-power-tile><span data-power>--</span></div>
      <div class="phone-row">
        <div><span data-hr>--</span><small>bpm</small></div>
        <div><span data-cad>--</span><small>rpm</small></div>
      </div>
      <div class="phone-next" data-next hidden><span class="phone-next-label">Next</span><span class="pill" data-next-pill></span><b data-next-len></b><span class="phone-next-when" data-next-when></span></div>
      <div class="phone-time" data-time>0:00</div>
      <div class="phone-status" data-status>Looking for Trainic on your Mac…</div>
      <div class="phone-awake" data-awake hidden>Tap the screen to keep it on</div>
      <div class="phone-full" data-full hidden>Full screen: Share ⬆︎ › Add to Home Screen, then open Trainic from there</div>
      <div class="pause-sign phone-pause" data-pause hidden><span></span><span></span></div>
    </div>`;
  const q = (sel: string) => root.querySelector<HTMLElement>(sel)!;
  const fmt = (v: number | null) => (v === null ? '--' : String(Math.round(v)));

  // Keep the phone awake for as long as this page is open. If the phone refuses
  // until it is touched, say so: a tap anywhere fixes it.
  keepScreenAwake((on) => (q('[data-awake]').hidden = on));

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
      q('[data-status]').textContent = gotData ? '' : 'Connected. Start a ride on your Mac.';
    });
    c.on('data', (raw) => {
      const d = raw as ScreenState;
      if (!gotData) q('[data-status]').textContent = '';
      q('[data-full]').hidden = true;
      gotData = true;
      q('[data-power]').textContent = fmt(d.power);
      q('[data-power-tile]').style.background = d.zoneColor && !d.paused ? d.zoneColor : '';
      q('[data-hr]').textContent = fmt(d.hr);
      q('[data-cad]').textContent = fmt(d.cadence);
      q('[data-time]').textContent = d.time;
      q('[data-pause]').hidden = !d.paused;
      q('.phone').classList.toggle('paused', d.paused);
      renderProgress(q('[data-prog]'), d.progress);
      q('[data-line]').textContent = d.line;
      q('[data-block]').textContent = d.block;
      q('[data-next]').hidden = !d.next;
      if (d.next) {
        q('[data-next-pill]').textContent = d.next.pill;
        q('[data-next-pill]').style.background = d.next.color;
        q('[data-next-len]').textContent = d.next.length;
        q('[data-next-when]').textContent = [d.next.watts, `in ${d.next.in}`].filter(Boolean).join(' · ');
      }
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
