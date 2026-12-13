// Records one sample per second. The clock starts on the first pedal stroke and
// pauses on its own after 10 s without pedaling; pedaling again resumes it.
// A forced pause (space bar) holds, even while pedaling, until you lift it.

import { getReading } from './live';

export interface Sample {
  ts: number; // epoch ms
  power: number | null;
  cadence: number | null;
  speed: number | null; // km/h
  hr: number | null;
  dist: number; // cumulative metres
}

export interface TimerEvent {
  ts: number;
  type: 'start' | 'stop';
}

export type RideState = 'waiting' | 'running' | 'autopaused' | 'paused';

export interface RideData {
  samples: Sample[];
  events: TimerEvent[];
  laps?: number[]; // free ride: sample index where each lap after the first starts
}

const AUTOPAUSE_AFTER_MS = 10_000;
const TICK_MS = 200;
const DRAFT_KEY = 'trainic.draft';

/**
 * The ride's single clock. Riding time is measured from the system clock
 * (performance.now), never by counting timer callbacks, which run late and
 * drift. One sample is recorded per whole second of riding time, so
 * samples.length is the riding time in seconds; everything else (the time
 * display, the workout position, blocks, time left) is derived from it.
 */
export class Recorder {
  state: RideState = 'waiting';
  data: RideData = { samples: [], events: [] };
  private activeMs = 0; // riding time banked before the current segment
  private segmentStart = 0; // performance.now() when the current segment began
  private idleSince: number | null = null;
  private sawPower = false;
  private ticker: Worker | null = null;
  private onChange: () => void;
  private weightKg: () => number;

  constructor(onChange: () => void, weightKg: () => number, resumeFrom?: RideData) {
    this.onChange = onChange;
    this.weightKg = weightKg;
    // Continuing an unfinished ride: its samples stay, the clock carries on from there
    // on the next pedal stroke.
    if (resumeFrom) {
      this.data = resumeFrom;
      this.activeMs = resumeFrom.samples.length * 1000;
      this.sawPower = resumeFrom.samples.some((s) => s.power !== null);
      if (resumeFrom.samples.length) this.state = 'autopaused';
    }
  }

  begin(): void {
    // The tick runs in a worker: Chrome slows page timers down to once a
    // minute when the window is hidden behind a movie, but not worker timers.
    const src = `setInterval(() => postMessage(0), ${TICK_MS});`;
    this.ticker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    this.ticker.onmessage = () => this.tick();
  }

  end(): RideData {
    this.ticker?.terminate();
    this.stopClock();
    clearDraft();
    return this.data;
  }

  /** Forced pause: holds even while pedaling, until resume(). */
  pause(): void {
    this.stopClock();
    if (this.state !== 'waiting') this.state = 'paused';
    this.onChange();
  }

  /** Ends a forced pause. The clock starts again on the next pedal stroke. */
  resume(): void {
    if (this.state === 'paused') this.state = 'autopaused';
    this.idleSince = null;
    this.onChange();
  }

  /** New lap from now (free ride). Ignored when the current lap hasn't started yet. */
  lap(): boolean {
    const at = this.data.samples.length;
    const laps = (this.data.laps ??= []);
    if (at === 0 || laps[laps.length - 1] === at) return false;
    laps.push(at);
    saveDraft(this.data);
    this.onChange();
    return true;
  }

  /** Riding time in whole seconds, pauses excluded. */
  get movingSeconds(): number {
    return this.data.samples.length;
  }

  /** Riding time in ms, from the clock itself. */
  private get elapsedMs(): number {
    return this.activeMs + (this.state === 'running' ? performance.now() - this.segmentStart : 0);
  }

  private startClock(): void {
    this.state = 'running';
    this.segmentStart = performance.now();
    this.idleSince = null;
    this.data.events.push({ ts: Date.now(), type: 'start' });
  }

  private stopClock(): void {
    if (this.state !== 'running') return;
    this.fillSamples();
    this.activeMs += performance.now() - this.segmentStart;
    this.data.events.push({ ts: Date.now(), type: 'stop' });
  }

  private tick(): void {
    const reading = getReading('power');
    if (reading !== null) this.sawPower = true;
    const pedaling = (getReading('cadence') ?? 0) > 0 || (reading ?? 0) > 0;

    if (this.state === 'paused') return;

    if (this.state === 'waiting' || this.state === 'autopaused') {
      if (!pedaling) return;
      this.startClock();
    } else if (!pedaling) {
      const now = performance.now();
      this.idleSince ??= now;
      if (now - this.idleSince >= AUTOPAUSE_AFTER_MS) {
        this.stopClock();
        this.state = 'autopaused';
        this.onChange();
        return;
      }
    } else {
      this.idleSince = null;
    }

    if (this.fillSamples()) this.onChange();
  }

  /** Records one sample for each whole second of riding time not yet recorded. */
  private fillSamples(): boolean {
    const elapsed = this.elapsedMs;
    const due = Math.floor(elapsed / 1000);
    let added = false;
    while (this.data.samples.length < due) {
      // After a late tick, date each sample at its own second.
      const ts = Date.now() - Math.max(0, elapsed - (this.data.samples.length + 1) * 1000);
      const reading = getReading('power');
      // Once a power source has been seen, silence means you are not pedaling: 0 W.
      const power = reading ?? (this.sawPower ? 0 : null);
      // Virtual speed from power, like Zwift: the trainer's own speed follows the gear,
      // which in ERG mode says nothing about the effort.
      const speed = power === null ? null : virtualSpeed(power, this.weightKg());
      const prev = this.data.samples[this.data.samples.length - 1];
      const dist = (prev?.dist ?? 0) + (speed ?? 0) / 3.6;
      this.data.samples.push({ ts: Math.round(ts), power, cadence: getReading('cadence'), speed, hr: getReading('hr'), dist });
      if (this.data.samples.length % 10 === 0) saveDraft(this.data);
      added = true;
    }
    return added;
  }
}

const BIKE_KG = 8;
const CDA = 0.32; // m², on the hoods
const CRR = 0.004; // good road tyres
const AIR = 1.225; // kg/m³

/** Flat-road speed in km/h for a steady power, no wind: air drag plus rolling resistance. */
export function virtualSpeed(watts: number, riderKg: number): number {
  if (watts <= 0) return 0;
  const roll = CRR * (riderKg + BIKE_KG) * 9.81;
  let lo = 0;
  let hi = 30; // m/s
  for (let i = 0; i < 40; i++) {
    const v = (lo + hi) / 2;
    if (0.5 * AIR * CDA * v ** 3 + roll * v > watts) hi = v;
    else lo = v;
  }
  return Math.round(((lo + hi) / 2) * 3.6 * 100) / 100;
}

function saveDraft(data: RideData): void {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(data));
  } catch {
    /* storage full: the ride still lives in memory */
  }
}

export function loadDraft(): RideData | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    const data = raw ? (JSON.parse(raw) as RideData) : null;
    return data && data.samples.length > 0 ? data : null;
  } catch {
    return null;
  }
}

export function clearDraft(): void {
  localStorage.removeItem(DRAFT_KEY);
  localStorage.removeItem(DRAFT_PLAN_KEY);
}

// The workout of the ride under way, so an unfinished ride can be continued with it.
const DRAFT_PLAN_KEY = 'trainic.draftPlan';
export function saveDraftPlan(plan: unknown): void {
  if (plan) localStorage.setItem(DRAFT_PLAN_KEY, JSON.stringify(plan));
  else localStorage.removeItem(DRAFT_PLAN_KEY);
}
export function loadDraftPlan<T>(): T | null {
  try {
    return JSON.parse(localStorage.getItem(DRAFT_PLAN_KEY) ?? 'null');
  } catch {
    return null;
  }
}
