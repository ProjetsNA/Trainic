// Built-in workouts, in % of FTP. Everything but the easy rides starts with a real
// warm-up (easy, then a few spikes). The FTP tests suggest a new FTP; the CP tests
// show your bests at the end.

import type { Step, Workout } from './workout';

const s = (minutes: number, from: number, to?: number): Step => (to === undefined ? { seconds: Math.round(minutes * 60), from } : { seconds: Math.round(minutes * 60), from, to });
const free = (minutes: number): Step => ({ seconds: minutes * 60, from: 0, free: true });
const reps = (n: number, ...steps: Step[]): Step[] => Array.from({ length: n }, () => steps.map((x) => ({ ...x }))).flat();
const sec = (seconds: number, from: number): Step => ({ seconds, from });
const allOut = (seconds: number): Step => ({ seconds, from: 0, free: true });
/** A step with a cadence target in rpm. */
const rpm = (step: Step, lo: number, hi = lo): Step => ({ ...step, cadence: [lo, hi] });

/** Warm-up before hard work: easy ramp, then 3 short spikes to lift the heart rate. 16 min. */
const warmUp = (): Step[] => [s(8, 0.5, 0.7), ...reps(3, sec(30, 1.2), s(1, 0.55)), s(3.5, 0.55)];
const coolDown = (minutes = 10): Step => s(minutes, 0.55, 0.4);

export interface LibraryEntry {
  workout: Workout;
  about: string;
}

export const LIBRARY: LibraryEntry[] = [
  {
    about: 'Very easy spin to recover. 90–95 rpm.',
    workout: { name: 'Recovery', unit: 'ftp', steps: [s(5, 0.4, 0.5), rpm(s(20, 0.5), 90, 95), s(5, 0.5, 0.4)] },
  },
  {
    about: 'Steady zone 2 at 60%, nothing else.',
    workout: { name: 'Cruise Z2', unit: 'ftp', steps: [s(10, 0.45, 0.6), s(60, 0.6), s(5, 0.55, 0.45)] },
  },
  {
    about: 'Zone 2 with 3 × 10 min in zone 3.',
    workout: { name: 'Z2 with Z3 blocks', unit: 'ftp', steps: [s(10, 0.45, 0.65), ...reps(3, s(15, 0.65), s(10, 0.82)), s(5, 0.55, 0.45)] },
  },
  {
    about: 'Zone 2 with a 15 s all-out sprint every 10 min.',
    workout: { name: 'Long with sprints', unit: 'ftp', steps: [...warmUp(), ...reps(6, s(10, 0.68), allOut(15), sec(45, 0.5)), coolDown(8)] },
  },
  {
    about: '3 × 12 min at 95%, 4 min easy between.',
    workout: { name: 'FTP builder', unit: 'ftp', steps: [...warmUp(), ...reps(3, s(12, 0.95), s(4, 0.55)), coolDown()] },
  },
  {
    about: '3 sets of 4 × (2 min at 95% / 1 min at 105%), 5 min easy between sets.',
    workout: {
      name: 'Over-under',
      unit: 'ftp',
      steps: [...warmUp(), ...reps(4, s(2, 0.95), s(1, 1.05)), s(5, 0.55), ...reps(4, s(2, 0.95), s(1, 1.05)), s(5, 0.55), ...reps(4, s(2, 0.95), s(1, 1.05)), coolDown()],
    },
  },
  {
    about: '6 × 2 min at 118% (PAM / VO2 max), 2 min easy between.',
    workout: { name: 'PAM builder', unit: 'ftp', steps: [...warmUp(), ...reps(6, s(2, 1.18), s(2, 0.5)), coolDown()] },
  },
  {
    about: '5 × 4 min at 88%, low cadence (55–65 rpm), 3 min easy at your own cadence.',
    workout: { name: 'Low RPM 4 min', unit: 'ftp', steps: [...warmUp(), ...reps(5, rpm(s(4, 0.88), 55, 65), s(3, 0.55)), coolDown()] },
  },
  {
    about: '3 sets: 2 min easy at 110–120 rpm, then 5 × 30 s at 100% at 120+ rpm. Rests at your own cadence.',
    workout: {
      name: 'High RPM bursts',
      unit: 'ftp',
      steps: [
        ...warmUp(),
        ...[0, 1, 2].flatMap((i) => [
          rpm(s(2, 0.6), 110, 120),
          s(1, 0.55),
          ...reps(5, rpm(sec(30, 1), 120, 130), sec(30, 0.55)),
          ...(i < 2 ? [s(4, 0.55)] : []),
        ]),
        coolDown(),
      ],
    },
  },
  {
    about: 'Warm-up with 3 × 30 s openers and 5 min at 105%, then 20 min all out (no ERG). FTP = 95% of the 20 min.',
    workout: {
      name: 'FTP test',
      unit: 'ftp',
      test: 'ftp20',
      steps: [s(10, 0.45, 0.7), ...reps(3, sec(30, 1.3), s(1, 0.55)), s(3, 0.55), s(5, 1.05), s(6, 0.5), allOut(20 * 60), coolDown()],
    },
  },
  {
    about: 'Steps of 1 min, +6% each, until you can\'t hold it. Press Next to cool down. FTP = 75% of your best minute.',
    workout: {
      name: 'Ramp test',
      unit: 'ftp',
      test: 'ramp',
      steps: [
        s(5, 0.35, 0.5),
        ...Array.from({ length: 21 }, (_, i) => s(1, Math.round((0.5 + i * 0.06) * 100) / 100)),
        s(5, 0.5, 0.35),
      ],
    },
  },
  {
    about: 'Warm-up with 3 × 30 s getting harder (110, 125, 140%), then 5 min all out. Shows your best 5 min.',
    workout: {
      name: 'CP 5 min test',
      unit: 'ftp',
      test: 'cp5',
      steps: [s(10, 0.45, 0.7), sec(30, 1.1), s(1.5, 0.55), sec(30, 1.25), s(1.5, 0.55), sec(30, 1.4), s(1.5, 0.55), s(5, 0.5), allOut(5 * 60), coolDown()],
    },
  },
  {
    about: 'Warm-up with 5, 10 and 15 s sprints getting harder, then 5 s, 30 s and 1 min all out. Shows your three bests.',
    workout: {
      name: 'CP 5s/30s/1min',
      unit: 'ftp',
      test: 'cpShort',
      steps: [
        s(10, 0.45, 0.7), sec(5, 1.3), sec(115, 0.55), sec(10, 1.6), sec(110, 0.55), sec(15, 1.9), sec(105, 0.55), s(5, 0.5),
        allOut(5), s(5, 0.5), allOut(30), s(8, 0.5), allOut(60), coolDown(),
      ],
    },
  },
];
