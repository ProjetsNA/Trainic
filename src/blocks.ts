// Finds the blocks of a ride from its power alone, for rides saved without their plan:
// the ride is cut into 5 s pieces, then neighbours with close averages are merged,
// closest first, until every block differs from the next by at least 5% of FTP
// (12% on a free ride, where power wanders).
// Blocks under 30 s stay only when 30% of FTP away from a neighbour (a sprint).
// Steps that line up on one slope are then joined into a single progressive block.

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
  return joinRamps(p, segs.map((x) => x.from)).slice(1);
}

/**
 * A ramp comes out of the merging above as a staircase. Neighbours are joined, best first,
 * while one straight sloped line fits them as well as their own levels do.
 */
function joinRamps(p: number[], starts: number[]): number[] {
  const n = p.length;
  const S = [0], ST = [0], STT = [0], SP = [0], SPP = [0], STP = [0];
  for (let t = 0; t < n; t++) {
    S.push(S[t] + 1); ST.push(ST[t] + t); STT.push(STT[t] + t * t);
    SP.push(SP[t] + p[t]); SPP.push(SPP[t] + p[t] * p[t]); STP.push(STP[t] + t * p[t]);
  }
  const flat = (a: number, b: number) => { const k = b - a; const sp = SP[b] - SP[a]; return SPP[b] - SPP[a] - (sp * sp) / k; };
  const line = (a: number, b: number) => {
    const k = b - a;
    const st = ST[b] - ST[a], sp = SP[b] - SP[a];
    const sxx = STT[b] - STT[a] - (st * st) / k;
    const sxy = STP[b] - STP[a] - (st * sp) / k;
    return flat(a, b) - (sxx > 0 ? (sxy * sxy) / sxx : 0);
  };
  type B = { from: number; to: number; cost: number; ramp: boolean };
  const bs: B[] = starts.map((from, i) => ({ from, to: starts[i + 1] ?? n, cost: 0, ramp: false }));
  for (const b of bs) b.cost = flat(b.from, b.to);
  // A model with fewer pieces is preferred unless the extra piece explains clearly more
  // than the noise would (a penalty in the spirit of BIC, noise measured on the blocks).
  const noise = bs.map((b) => b.cost / (b.to - b.from)).sort((x, y) => x - y)[Math.floor(bs.length / 2)] ?? 0;
  const penalty = 3 * noise * Math.log(Math.max(n, 2));
  for (;;) {
    let best = -1;
    let gain = 0;
    for (let i = 0; i < bs.length - 1; i++) {
      const g = bs[i].cost + bs[i + 1].cost + penalty - line(bs[i].from, bs[i + 1].to);
      if (g >= gain && bs[i].to - bs[i].from >= MIN_BLOCK_S && bs[i + 1].to - bs[i + 1].from >= MIN_BLOCK_S) { gain = g; best = i; }
    }
    if (best < 0) break;
    const [a, b] = [bs[best], bs[best + 1]];
    bs.splice(best, 2, { from: a.from, to: b.to, cost: line(a.from, b.to), ramp: true });
  }
  // The staircase leaves a ramp's ends a step off: slide each edge (up to 2 min) to where
  // both sides fit best, each with its own shape (flat or sloped).
  const fit = (b: B, a: number, z: number) => (b.ramp ? line(a, z) : flat(a, z));
  for (let i = 0; i < bs.length - 1; i++) {
    const [a, b] = [bs[i], bs[i + 1]];
    if (!a.ramp && !b.ramp) continue;
    let at = a.to;
    let cost = fit(a, a.from, a.to) + fit(b, b.from, b.to);
    const lo = Math.max(a.from + MIN_BLOCK_S, a.to - 120);
    const hi = Math.min(b.to - MIN_BLOCK_S, a.to + 120);
    for (let x = lo; x <= hi; x++) {
      const c = fit(a, a.from, x) + fit(b, x, b.to);
      if (c < cost) { cost = c; at = x; }
    }
    a.to = b.from = at;
  }
  return bs.map((b) => b.from);
}
