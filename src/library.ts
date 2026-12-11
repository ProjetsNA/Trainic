// Built-in workouts, in % of FTP. The two tests suggest a new FTP at the end.

import type { Step, Workout } from './workout';

const s = (minutes: number, from: number, to?: number): Step => (to === undefined ? { seconds: Math.round(minutes * 60), from } : { seconds: Math.round(minutes * 60), from, to });
const free = (minutes: number): Step => ({ seconds: minutes * 60, from: 0, free: true });
const reps = (n: number, ...steps: Step[]): Step[] => Array.from({ length: n }, () => steps.map((x) => ({ ...x }))).flat();

export interface LibraryEntry {
  workout: Workout;
  about: string;
}

export const LIBRARY: LibraryEntry[] = [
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
    about: '25 min warm-up with openers and a 5 min effort, then 20 min all out (no ERG), then cool down. FTP = 95% of the 20 min.',
    workout: {
      name: '20 min FTP test',
      unit: 'ftp',
      test: 'ftp20',
      steps: [
        s(10, 0.45, 0.7),
        ...reps(3, s(1, 0.95), s(1, 0.5)),
        s(4, 0.55),
        s(5, 1.05),
        s(6, 0.5),
        free(20),
        s(10, 0.55, 0.4),
      ],
    },
  },
  {
    about: 'Easy aerobic hour.',
    workout: { name: 'Endurance 1h', unit: 'ftp', steps: [s(10, 0.5, 0.65), s(45, 0.68), s(5, 0.6, 0.45)] },
  },
  {
    about: '3 x 12 min at 90%, 4 min easy between.',
    workout: { name: 'Sweet spot 3x12', unit: 'ftp', steps: [s(10, 0.5, 0.75), ...reps(3, s(12, 0.9), s(4, 0.55)), s(6, 0.55, 0.4)] },
  },
  {
    about: '5 x 3 min at 115%, 3 min easy between.',
    workout: { name: 'VO2 max 5x3', unit: 'ftp', steps: [s(12, 0.5, 0.75), s(3, 0.55), ...reps(5, s(3, 1.15), s(3, 0.5)), s(8, 0.55, 0.4)] },
  },
];
