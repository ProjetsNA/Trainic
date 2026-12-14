// Finds the blocks of a ride from its power alone, for rides saved without their plan:
// the ride is cut into 5 s pieces, then neighbours with close averages are merged,
// closest first, until every block differs from the next by at least 5% of FTP
// (12% on a free ride, where power wanders).
// Blocks under 30 s stay only when 30% of FTP away from a neighbour (a sprint).

import type { Sample } from './recorder';

const PIECE_S = 5;
const MIN_BLOCK_S = 30; // shorter blocks stay only when they stand out (a sprint)
const TINY_S = 10; // always joins a neighbour
const STEP_OF_FTP = 0.05; // a workout: steps from the plan
const STEP_FREE_OF_FTP = 0.12; // a free ride: only clear changes of effort
const SPRINT_OF_FTP = 0.3;

interface Seg { from: number; n: number; sum: number }

/** Start index of each block after the first. */
export function detectBlocks(samples: Sample[], ftp: number, free = false): number[] {
  const p = samples.map((s) => s.power ?? 0);
  const segs: Seg[] = [];
  for (let i = 0; i < p.length; i += PIECE_S) {
    const n = Math.min(PIECE_S, p.length - i);
    let sum = 0;
    for (let j = i; j < i + n; j++) sum += p[j];
    segs.push({ from: i, n, sum });
  }
  const mean = (s: Seg) => s.sum / s.n;
  const step = (free ? STEP_FREE_OF_FTP : STEP_OF_FTP) * ftp;
  for (;;) {
    // The cheapest merge allowed: the one that changes the fit the least.
    let best = -1;
    let bestCost = Infinity;
    for (let i = 0; i < segs.length - 1; i++) {
      const a = segs[i];
      const b = segs[i + 1];
      const d = Math.abs(mean(a) - mean(b));
      const short = Math.min(a.n, b.n);
      const keep = short < TINY_S ? false : short < MIN_BLOCK_S ? d >= SPRINT_OF_FTP * ftp : d >= step;
      if (keep) continue;
      const cost = ((a.n * b.n) / (a.n + b.n)) * d * d;
      if (cost < bestCost) { bestCost = cost; best = i; }
    }
    if (best < 0) break;
    const [a, b] = [segs[best], segs[best + 1]];
    segs.splice(best, 2, { from: a.from, n: a.n + b.n, sum: a.sum + b.sum });
  }
  return segs.slice(1).map((s) => s.from);
}
