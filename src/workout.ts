// A structured workout: a list of steps with power targets as a fraction of FTP.
// Synced workouts (Nolio) will be converted into this shape.

export interface Step {
  seconds: number;
  from: number; // target at the start of the step, fraction of FTP
  to?: number; // target at the end, for ramps; same as `from` when missing
}

export interface Workout {
  name: string;
  steps: Step[];
}

export const totalSeconds = (w: Workout): number => w.steps.reduce((a, s) => a + s.seconds, 0);

/** Target (fraction of FTP) at second `t` of the workout, or null past the end. */
export function targetAt(w: Workout, t: number): number | null {
  let start = 0;
  for (const s of w.steps) {
    if (t < start + s.seconds) {
      const k = (t - start) / s.seconds;
      return s.from + ((s.to ?? s.from) - s.from) * k;
    }
    start += s.seconds;
  }
  return null;
}

/** A sample session, to preview the workout view with ?sim&workout. */
export const DEMO_WORKOUT: Workout = {
  name: '4 x 4 min VO2',
  steps: [
    { seconds: 600, from: 0.5, to: 0.7 },
    ...Array.from({ length: 4 }, () => [
      { seconds: 240, from: 1.08 },
      { seconds: 180, from: 0.55 },
    ]).flat(),
    { seconds: 600, from: 0.6, to: 0.45 },
  ],
};
