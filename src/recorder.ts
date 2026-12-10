// Records one sample per second. The clock starts on the first pedal stroke and
// pauses on its own after 10 s without pedaling (pedaling again resumes). A
// manual pause holds until you press Continue. Coasting time counts as 0 W.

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
}

const AUTOPAUSE_AFTER_S = 10;
const DRAFT_KEY = 'trainic.draft';

export class Recorder {
  state: RideState = 'waiting';
  data: RideData = { samples: [], events: [] };
  private idleSeconds = 0;
  private sawPower = false;
  private timer: number | undefined;
  private onChange: () => void;

  constructor(onChange: () => void) {
    this.onChange = onChange;
  }

  begin(): void {
    this.timer = window.setInterval(() => this.tick(), 1000);
  }

  end(): RideData {
    clearInterval(this.timer);
    if (this.state === 'running') this.data.events.push({ ts: Date.now(), type: 'stop' });
    clearDraft();
    return this.data;
  }

  pause(): void {
    if (this.state === 'running') this.data.events.push({ ts: Date.now(), type: 'stop' });
    if (this.state !== 'waiting') this.state = 'paused';
    this.onChange();
  }

  /** Back to riding now. Until you pedal again, the time counts at 0 W. */
  resume(): void {
    if (this.state === 'paused' || this.state === 'autopaused') {
      this.state = 'running';
      this.data.events.push({ ts: Date.now(), type: 'start' });
    }
    this.idleSeconds = 0;
    this.onChange();
  }

  /** Seconds of riding, pauses excluded. */
  get movingSeconds(): number {
    return this.data.samples.length;
  }

  private tick(): void {
    const reading = getReading('power');
    if (reading !== null) this.sawPower = true;
    // Once a power source has been seen, silence means you are not pedaling: 0 W.
    const power = reading ?? (this.sawPower ? 0 : null);
    const cadence = getReading('cadence');
    const pedaling = (cadence ?? 0) > 0 || (power ?? 0) > 0;

    if (this.state === 'paused') return;

    if (this.state === 'waiting' || this.state === 'autopaused') {
      if (!pedaling) return;
      this.state = 'running';
      this.idleSeconds = 0;
      this.data.events.push({ ts: Date.now(), type: 'start' });
    } else if (!pedaling) {
      this.idleSeconds++;
      if (this.idleSeconds >= AUTOPAUSE_AFTER_S) {
        this.state = 'autopaused';
        this.data.events.push({ ts: Date.now(), type: 'stop' });
        this.onChange();
        return;
      }
    } else {
      this.idleSeconds = 0;
    }

    let speed = getReading('speed');
    if (speed === null && power !== null) speed = estimateSpeed(power);
    const prev = this.data.samples[this.data.samples.length - 1];
    const dist = (prev?.dist ?? 0) + ((speed ?? 0) / 3.6);
    this.data.samples.push({ ts: Date.now(), power, cadence, speed, hr: getReading('hr'), dist });

    if (this.data.samples.length % 10 === 0) saveDraft(this.data);
    this.onChange();
  }
}

// Rough flat-road speed for trainers that only report power.
function estimateSpeed(watts: number): number {
  return watts > 0 ? Math.cbrt(watts) * 5.5 : 0;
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
}
